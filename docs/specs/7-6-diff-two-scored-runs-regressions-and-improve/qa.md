Status: draft

# QA: Diff two scored runs (regressions and improvements)

I added and changed no tests. Every scenario already has a test at or near its allocated layer, and all checks passed. The diff I was given was truncated, so I could not review `src/diff.ts` after `parseCase`, `src/results.ts` or `src/results.test.ts`. I did not use the Playwright skill, because this is a CLI with no browser layer.

| Scenario | Layer | Test | Status | Notes |
| -------- | ----- | ---- | ------ | ----- |
| S1 regression | unit (plan: W2) | [src/diff.test.ts](../../../src/diff.test.ts) "S1 regression, S2 improvement, unchanged" | covered | Asserts the regression list and counts. Also covered through the command in [src/diff-command.test.ts](../../../src/diff-command.test.ts) (exit 0, `regressions 1`, `c1 (single-chunk)`, and `regressions` in `diff.json`) and through `main` in [src/cli.test.ts](../../../src/cli.test.ts). The `main` test only covers the zero-regressions case. |
| S2 improvement | unit (W2) | [src/diff.test.ts](../../../src/diff.test.ts) "S1 regression, S2 improvement, unchanged" | covered | Asserts that `c2` is in improvements and not in regressions. No command-level assertion that an improvement is printed or written to `diff.json`. This is a minor gap, because the plan allocates S2 to the unit layer only. |
| S3 hash guard and `--force` | integration (W3) | [src/diff-command.test.ts](../../../src/diff-command.test.ts) "refuses different golden hashes…", "proceeds with --force…", "--force with equal hashes…", "keeps an existing diff.json when the new diff fails" | covered | Asserts exit 1, both hashes on stderr, and no `diff.json` or temp file. With `--force` it asserts exit 0, a warning, `forced: true` and both hashes. It also asserts `forced: false` when the hashes match. |
| S4 identical runs | unit (W2) | [src/diff.test.ts](../../../src/diff.test.ts) "S4 identical input gives zero deltas and no changes" | covered | Checks every overall and per-type delta with `Object.is(v, 0)`. This also guards against `-0`. Command-level coverage is in [src/diff-command.test.ts](../../../src/diff-command.test.ts) "identical runs show no changes…". |
| S5 case in only one run | unit (W2) | [src/diff.test.ts](../../../src/diff.test.ts) "S5 reports cases in only one run separately" | covered | Also covered through the command, which prints `only in baseline:` and `only in new:`. |
| S6 deltas, overall and per type, with null as `-` | unit (W2) | [src/diff.test.ts](../../../src/diff.test.ts) "S6 computes new - baseline…", "gives null when either side is null, never 0", "uses the union of types…" | covered | The command test named "prints a dash for null deltas…" has no assertion on the `-` output. The fixture has a null `meanRecall`, so the dash is probably printed, but nothing checks it. The test name is also misleading. The `num` formatter is the only untested piece, and the plan allocates S6 to the unit layer. I recommend one added assertion on the delta row. |
| S7 unscored case | unit (W2) | [src/diff.test.ts](../../../src/diff.test.ts) "S7 unscored is not comparable, with reasons" | covered | Asserts both reasons, `null` for the scored side, and no regression. Also covered through the command output `baseline: scored; new: target error`. |
| S8 missing or invalid `scores.json` | integration (W3) | [src/diff-command.test.ts](../../../src/diff-command.test.ts) "exits 1 and names the file: %s (S8)" | covered | Table of four cases: missing in either run, invalid JSON, and wrong shape. It asserts exit 1, the file path on stderr, and no `diff.json` or temp file. |
| S9 usage error | integration (W3) | [src/diff-command.test.ts](../../../src/diff-command.test.ts) "exits 2 with the usage line: %s (S9)" | covered | Six argument shapes, with exact stderr and empty stdout. [src/cli.test.ts](../../../src/cli.test.ts) also checks the usage text through `main`. |
| S10 re-diff overwrite | integration (W3, W1) | [src/diff-command.test.ts](../../../src/diff-command.test.ts) "overwrites an existing diff.json, leaves no temp file and keeps the baseline unchanged (S10)" | covered | Compares a byte snapshot of the baseline directory before and after. The write-failure test removes the temp file. |

The plan's W1 `writeDiff` unit tests in `src/results.test.ts` could not be verified from the truncated diff. `results.test.ts` passes with 16 tests, but I did not see which of them cover `writeDiff`.

## Commands run

- `pnpm test`: exit 0. 18 files and 268 tests passed. This includes `diff.test.ts` (18), `diff-command.test.ts` (20) and `cli.test.ts` (31).
- `pnpm typecheck`: exit 0.
- `pnpm lint`: exit 0.

No product defects found.

## Remaining gaps

- The null-delta output assertion described under S6.
- No command-level assertion that an improvement is printed.
- Not verified: the `writeDiff` tests in `src/results.test.ts`, and the part of `src/diff.ts` after `parseCase`, which the truncated diff cut off.
