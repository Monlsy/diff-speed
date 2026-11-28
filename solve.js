// Fast drop-in for makefun-diff 1.0.0: returns the identical patch string, faster.
// Myers's greedy search with make.fun's exact tie-break (deletion wins when both
// candidates reach the same point into the old text, no edge-diagonal pruning, no
// move past either text's end), the same common prefix/suffix trim, and the same
// patch layout (3 context lines, runs at most 6 kept lines apart share a hunk, a
// line with no trailing newline is written with one plus a "%" line).
// Speed comes from two things: (1) interning, so every line comparison in the
// search is an integer comparison; (2) a V-array Myers search that stores one
// integer per (distance, diagonal) and backtracks, instead of building a linked
// list of path objects on every step.

export const FORMAT = 'makefun-diff/1';
export const CONTEXT = 3;

const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** Split a text into lines (each with its "\n", the last one without when absent). */
function splitLines(text) {
  const parts = text.split('\n');
  const lines = new Array(parts.length);
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') lines[last] = parts[last];
  else lines.length = last;
  return lines;
}

/**
 * Intern the lines of both texts of one case: equal strings share one integer id.
 * Returns { a, b, aIds, bIds } where a/b are the line strings and aIds/bIds the
 * parallel Int32Arrays of ids.
 */
function intern(oldText, newText) {
  const a = splitLines(oldText);
  const b = splitLines(newText);
  const ids = new Map();
  const aIds = new Int32Array(a.length);
  const bIds = new Int32Array(b.length);
  let next = 0;
  for (let i = 0; i < a.length; i++) {
    const s = a[i];
    let id = ids.get(s);
    if (id === undefined) { id = next++; ids.set(s, id); }
    aIds[i] = id;
  }
  for (let i = 0; i < b.length; i++) {
    const s = b[i];
    let id = ids.get(s);
    if (id === undefined) { id = next++; ids.set(s, id); }
    bIds[i] = id;
  }
  return { a, b, aIds, bIds };
}

// ---------------------------------------------------------------- Myers search (V-array + backtrack)

/**
 * The runs of the edit script, [{ kind, count }] in order, for the id arrays.
 * A run's kind is KEEP, DELETE or INSERT. The search is the baseline's: the
 * furthest-reaching path on each diagonal, deletion preferred on a tie, no move
 * past either text's end, and the first path to both ends wins.
 */
function editRuns(oldIds, newIds) {
  const N = oldIds.length;
  const M = newIds.length;
  if (N === 0 && M === 0) return [];
  if (N === 0) return [{ kind: INSERT, count: M }];
  if (M === 0) return [{ kind: DELETE, count: N }];

  const maxD = N + M;
  // Vs[d] is an Int32Array of length 2*d+1, indexed by k+d, holding the oldPos
  // (index of the last old line consumed, -1 for none) of the furthest path on
  // diagonal k at edit distance d; -2 means no path on that diagonal.
  const Vs = new Array(maxD + 1);

  // d = 0, k = 0: start before both texts, follow the common prefix snake.
  let V0 = new Int32Array(1);
  let x = -1;
  let y = -1;
  while (x + 1 < N && y + 1 < M && oldIds[x + 1] === newIds[y + 1]) { x++; y++; }
  V0[0] = x;
  Vs[0] = V0;
  if (x + 1 >= N && y + 1 >= M) return [{ kind: KEEP, count: N }];

  let D = -1;
  for (let d = 1; d <= maxD; d++) {
    const Vd = new Int32Array(2 * d + 1);
    const Vprev = Vs[d - 1];
    const pm1 = d - 1;
    let done = false;
    for (let k = -d; k <= d; k += 2) {
      // The (d-1) paths on diagonals k-1 (deletion source) and k+1 (insertion).
      // Vprev is indexed by k'+pm1 for k' in [-pm1, pm1]; out of range means none.
      let removeOldPos = -2;
      let addOldPos = -2;
      const km1 = k - 1;
      if (km1 >= -pm1 && km1 <= pm1) removeOldPos = Vprev[km1 + pm1];
      const kp1 = k + 1;
      if (kp1 >= -pm1 && kp1 <= pm1) addOldPos = Vprev[kp1 + pm1];
      const canRemove = removeOldPos !== -2 && removeOldPos + 1 < N;
      const canAdd = addOldPos !== -2 && addOldPos - k < M;
      if (!canRemove && !canAdd) {
        Vd[k + d] = -2;
        continue;
      }
      const byDeletion = canRemove ? removeOldPos + 1 : -2;
      const byInsertion = canAdd ? addOldPos : -2;
      let xx;
      let yy;
      if (byDeletion >= byInsertion) {
        xx = removeOldPos + 1;
        yy = xx - k;
      } else {
        xx = addOldPos;
        yy = xx - k;
      }
      while (xx + 1 < N && yy + 1 < M && oldIds[xx + 1] === newIds[yy + 1]) { xx++; yy++; }
      Vd[k + d] = xx;
      if (xx + 1 >= N && yy + 1 >= M) { D = d; done = true; break; }
    }
    Vs[d] = Vd;
    if (done) break;
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack from (N-1, M-1) at distance D, diagonal k = N-M, rebuilding the
  // runs from the end. At each step the d-th move is the one the forward pass
  // chose on this diagonal (deletion on a tie), and the snake before it is the
  // run of equal lines that ends where the move landed.
  const rev = [];
  let cx = N - 1;
  let cy = M - 1;
  for (let d = D; d >= 1; d--) {
    const k = cx - cy;
    const Vprev = Vs[d - 1];
    const pm1 = d - 1;
    let removeOldPos = -2;
    let addOldPos = -2;
    const km1 = k - 1;
    if (km1 >= -pm1 && km1 <= pm1) removeOldPos = Vprev[km1 + pm1];
    const kp1 = k + 1;
    if (kp1 >= -pm1 && kp1 <= pm1) addOldPos = Vprev[kp1 + pm1];
    const canRemove = removeOldPos !== -2 && removeOldPos + 1 < N;
    const canAdd = addOldPos !== -2 && addOldPos - k < M;
    const byDeletion = canRemove ? removeOldPos + 1 : -2;
    const byInsertion = canAdd ? addOldPos : -2;
    let mx;
    let my;
    let isDel;
    if (byDeletion >= byInsertion) {
      mx = removeOldPos + 1;
      my = mx - k;
      isDel = true;
    } else {
      mx = addOldPos;
      my = mx - k;
      isDel = false;
    }
    // The snake from (mx, my) to (cx, cy): kept lines after the move.
    const keep = cx - mx;
    if (keep > 0) rev.push({ kind: KEEP, count: keep });
    rev.push({ kind: isDel ? DELETE : INSERT, count: 1 });
    // Step back to the point before the move.
    if (isDel) {
      cx = removeOldPos;
      cy = cx - (k - 1);
    } else {
      cx = addOldPos;
      cy = cx - (k + 1);
    }
  }
  // The initial snake at d = 0: kept lines from the start to (cx, cy).
  const firstKeep = cx + 1;
  if (firstKeep > 0) rev.push({ kind: KEEP, count: firstKeep });
  rev.reverse();
  // Merge adjacent runs of the same kind.
  const runs = [];
  for (const r of rev) {
    const last = runs.at(-1);
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

// ---------------------------------------------------------------- the patch

/** A line as the patch writes it: op, the line, a newline, "%" when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** make.fun's own patch of input.old into input.new. */
export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const { a, b, aIds, bIds } = intern(input.old, input.new);
  const n = a.length;
  const m = b.length;
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(aIds.subarray(prefix, n - suffix), bIds.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.at(-1);
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  const hunks = [];
  for (const c of changes) {
    const h = hunks.at(-1);
    const prev = h?.at(-1);
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h.at(-1);
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}

/** The entrypoint: makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  return diffPatch(input);
}
