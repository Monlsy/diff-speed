# Fast Diff

A faster drop-in for makefun-diff 1.0.0, built for make.fun's [Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126) bounty.

[![bounty](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Monlsy/diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Monlsy/diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

`solve.js` returns the exact same patch string as makefun-diff 1.0.0 for every
input, but faster: line interning (integer comparisons instead of string
comparisons) and a V-array Myers search with backtracking (one integer per
distance/diagonal, no path objects allocated on every step). On the practice
set it runs about 2.2x faster than the house baseline, with byte-identical
output.

`main.ts` is the driver: it reads `/input/cases.json`, answers each case with
`run()`, and writes `/output/answers.json`.
