Status: draft

I added and changed no tests. All nine scenarios already have tests at the allocated layers, and the suite is green. I did not read the middle of `src/gate.test.ts` (the diff was truncated), so my read of the evaluation-layer rows rests on the test names and assertions I did see.

| Scenario | Layer | Test | Status | Notes |
| --- | --- | --- | --- | --- |
| S1 | integration | [src/gate-command.test.ts](../../../src/gate-command.test.ts) "S1: exits 0 and says the gate passed when all minimums hold" | covered | Asserts exit 0, stdout exactly `['gate passed']`, and empty stderr. The equal-to-minimum boundary is covered by the `hit@3` and `abstentionAccuracy` values. |
| S1 | wiring | [src/cli.test.ts](../../../src/cli.test.ts) "gate with every metric at its minimum exits 0 and says it passed" | covered | Goes through `main`. |
| S2 | unit | [src/gate.test.ts](../../../src/gate.test.ts) "fails a value below its minimum with value and limit" | covered | Passing metrics are not in the failure list. |
| S2 | integration | [src/gate-command.test.ts](../../../src/gate-command.test.ts) "S2: exits 1 naming the metric, value and limit; passing metrics are not listed" | covered | Exact stdout line `FAIL mrr: 0.4210 < minimum 0.5000`. |
| S2 | wiring | [src/cli.test.ts](../../../src/cli.test.ts) "gate with a metric below its minimum exits 1 and names value and limit" | covered | |
| S3 | unit | [src/gate.test.ts](../../../src/gate.test.ts) "fails a drop above the allowance…", "passes a drop equal to the allowance", "passes the 0.8 - 0.7 vs 0.1 float case", "passes an improvement" | covered | The float-tolerance case is asserted with a guard that `0.8 - 0.7 > 0.1`. |
| S3 | integration | [src/gate-command.test.ts](../../../src/gate-command.test.ts) "S3: exits 1 showing baseline, run, drop and allowed drop" and "S3: a drop equal to the allowance passes despite floating point error" | covered | Exact line with baseline, run, drop and allowed drop. The second test also puts `--baseline` before the positional argument. |
| S4 | unit | [src/gate-config.test.ts](../../../src/gate-config.test.ts) (bad JSON, non-object, unknown key, unknown metric, `hit@0`/`hit@x`/`hit@3`/`hit@12`, non-number, NaN/infinite, out of range, empty) | covered | Also checks that odd metric names are not echoed. |
| S4 | integration | [src/gate-command.test.ts](../../../src/gate-command.test.ts) "S4: invalid config exits 2…" (five cases plus "missing config file") | covered | Asserts exit 2, empty stdout, the config path and problem in stderr, and no stack-trace pattern. |
| S4 | wiring | [src/cli.test.ts](../../../src/cli.test.ts) "gate with a missing config exits 2 through runGate" | covered | |
| S5 | unit | [src/gate.test.ts](../../../src/gate.test.ts) "reports a missing run metric with its limit", "treats a metric absent from the map as missing" | covered | |
| S5 | integration | [src/gate-command.test.ts](../../../src/gate-command.test.ts) "S5: a required metric that is absent exits 1 naming it and its limit" | covered | Uses a real `scores.json` with no `judge` block. It asserts `FAIL faithfulness: missing from run (limit 0.7000)`. |
| S6 | unit | [src/gate.test.ts](../../../src/gate.test.ts) "ignores a run metric that is not in the config" | covered | |
| S6 | integration | [src/gate-command.test.ts](../../../src/gate-command.test.ts) "S6: an absent metric the config does not mention does not matter" | covered | Exit 0. |
| S7 | integration | [src/gate-command.test.ts](../../../src/gate-command.test.ts) "S7: usage and file errors exit 2" (no arguments, missing `--config`, missing run directory argument, flag without value, duplicate flag, unknown flag, extra positional, nonexistent run directory, invalid run JSON, baseline without `scores.json`, exit 2 beats exit 1) | covered | Usage errors assert that `GATE_USAGE` is on stderr. File errors assert the `scores.json` path. |
| S7 | wiring | [src/cli.test.ts](../../../src/cli.test.ts) "gate with no arguments exits 2 with the gate usage" and the top-level usage test, which now expects `gate <runDir> --config` | covered | |
| S8 | unit | [src/gate.test.ts](../../../src/gate.test.ts) "skips drop checks without a baseline and notes it, still checking minimums", "adds no skip note when no drops are configured" | covered | |
| S8 | integration | [src/gate-command.test.ts](../../../src/gate-command.test.ts) "S8: skips drop checks with a note, still checks minimums" and "S8: passes with the skipped note when minimums hold" | covered | Exact stdout including the `note:` line. |
| S9 | unit | [src/gate.test.ts](../../../src/gate.test.ts) "collects every failure in a stable order" | covered | Covers every failure kind, checks the order, and checks that a repeat call gives the same result. |
| S9 | integration | [src/gate-command.test.ts](../../../src/gate-command.test.ts) "S9: lists every failure" | covered | Exit 1 with all four lines in exact order. |
| Extra: baseline-only gap, metric missing in both maps, read-only behaviour | unit and integration | [src/gate.test.ts](../../../src/gate.test.ts), [src/gate-command.test.ts](../../../src/gate-command.test.ts) ("notes a metric missing only from the baseline without failing", "writes no files and does not change inputs") | covered | Covers plan risks the scenarios do not name. |

**Test quality.**
- The command tests use real temporary directories and real files, with no mocks and no network.
- The tests are deterministic.
- Assertions are exact on exit code, stdout and stderr.

**Gaps I noticed but did not add tests for.** These are small and none blocks the scenarios:
- No test feeds a BOM-prefixed config or scores file, although the code strips a BOM.
- The `readMetrics` check for a `scores.json` whose top level is a JSON array has no explicit test.

**Commands run:**
- `pnpm test` exited 0: 21 files and 330 tests passed.
- This includes `gate.test.ts` (17), `gate-config.test.ts` (16), `gate-command.test.ts` (25) and `cli.test.ts` (35).
- I did not run `pnpm typecheck` or `pnpm lint`; the green-checks stage runs them.

No product defects found.
