Status: draft

| Scenario | Layer | Test | Status | Notes |
| -------- | ----- | ---- | ------ | ----- |
| S1 | unit | [src/retrieval-metrics.test.ts](../../../src/retrieval-metrics.test.ts) | covered | "S1: expected source ranked first" asserts hit1, hit3, hit5 and rr. |
| S2 | unit | [src/retrieval-metrics.test.ts](../../../src/retrieval-metrics.test.ts) | covered | rr is asserted as 1/3. A further test checks that rr scans past the top 5 while hit@5 does not. |
| S3 | unit | [src/retrieval-metrics.test.ts](../../../src/retrieval-metrics.test.ts) | covered | All hits and rr are 0. An exact-match, no-normalisation test is also present. |
| S4 | unit | [src/retrieval-metrics.test.ts](../../../src/retrieval-metrics.test.ts) | covered | Recall is 0.5. A distinct-source and top-5-only recall test is present. S1 checks that recall is null for a single-expected-source case. |
| S5 | unit | [src/retrieval-metrics.test.ts](../../../src/retrieval-metrics.test.ts) | covered | The case is skipped with null metrics. The skipped count is asserted in the S7 test. The plan also asks for a command-level check, and the S8 test covers it with `skipped: 1`. |
| S6 | unit | [src/retrieval-metrics.test.ts](../../../src/retrieval-metrics.test.ts) | covered | The error status is asserted, with null metrics (not zeros). Error takes precedence over skipped. The command-level `errors: 1` check is in the S8 test. |
| S7 | unit | [src/retrieval-metrics.test.ts](../../../src/retrieval-metrics.test.ts) | covered | Covers overall and per-type means with counts. A group with no scored cases reports null. |
| S8 | integration | [src/score-command.test.ts](../../../src/score-command.test.ts) | covered | Two tests. One uses an in-memory file system and checks the table, the `scores.json` content and that the inputs are unchanged. The other uses a real temp directory and checks that the inputs are byte-identical and `scores.json` exists. |
| S9 | integration | [src/score-command.test.ts](../../../src/score-command.test.ts) | covered | `it.each` covers a missing runDir, a missing or malformed `results.json`, a missing or bad golden file and an unknown id. Each case asserts exit 1, a named message, no stdout and no write. A write-failure test and a usage test are also present. |

Weak points noted but not changed. None of them fails a scenario:
- [src/score-fixtures.test.ts](../../../src/score-fixtures.test.ts) and `test/fixtures/score/**` are only checked by loading them. `runScore` is never run end-to-end against the real fixture run directory. The in-memory and temp-directory tests already cover S8 and S9 at the command level.
- The S9 "bad golden" case only matches `/golden/`. That is loose but it does name the problem.
- No `cli.ts` dispatch test runs `score` through the CLI. Only the usage line is asserted in `cli.test.ts`.

No test files were added or edited by this QA pass.

Commands run:
- `pnpm test`: not run. `run_command` was unavailable in this session. Discovery was from reading the diff only.
- `pnpm typecheck` and `pnpm lint`: not run, for the same reason.

All statuses above are from reading the tests, not from executing them. The green checks must run them.
