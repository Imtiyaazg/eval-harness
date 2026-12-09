Status: draft

I found a test for every scenario at the allocated layer, and `pnpm test` passed. Several assertions are weaker than the spec's Then-clauses, and I did not strengthen them. I changed no files.

| Scenario | Layer | Test | Status | Notes |
| --- | --- | --- | --- | --- |
| S1 | integration (in-process `main`, stub) | [src/cli.test.ts](../../../src/cli.test.ts) "S1: records every case with body and latency" | covered | Checks exit code, metadata, golden order, body and `latencyMs`. It never asserts `httpStatus` 200 on each case. |
| S2 | integration | [src/cli.test.ts](../../../src/cli.test.ts) "S2: a 500 is recorded…" | covered | Checks statuses, `httpStatus` 500 and exit 0. It does not assert that the error text is non-empty. [src/runner.test.ts](../../../src/runner.test.ts) does check that the error text contains 500. |
| S3 | integration (200 ms injected timeout) | [src/cli.test.ts](../../../src/cli.test.ts) "S3: a hanging case is a timeout…" | covered | Checks `timeout` then `ok` and exit 0. It does not assert "no body" or the latency at this layer. The unit test in [src/runner.test.ts](../../../src/runner.test.ts) covers both. |
| S4 | integration (closed port) | [src/cli.test.ts](../../../src/cli.test.ts) "S4: unreachable target…" | covered | Checks that both cases are `network_error` and exit is 0. It does not assert the error text or `httpStatus` null. `readDoc` does confirm that `results.json` was written. |
| S5 | integration | [src/cli.test.ts](../../../src/cli.test.ts) "S5: two runs get separate directories and ids" | covered | Checks that two distinct directories exist. It does not check that each holds a `results.json` with a matching `runId` in its metadata. It does not check the exit codes of the two runs. |
| S6 | integration | [src/cli.test.ts](../../../src/cli.test.ts) "S6: a body outside the contract…" | covered | Checks `contract_error` and exit 0. It does not assert that the parsed body is kept at this layer. The unit test in [src/runner.test.ts](../../../src/runner.test.ts) does. |
| S7 | integration | [src/cli.test.ts](../../../src/cli.test.ts) "S7: invalid JSON and credentials…" | covered | Checks `invalid_json`, exit 0 and that credentials are absent from the stored output. It does not assert the error text or that the run continues. It also mixes in a credentials-in-URL concern, which would be better as its own test. |
| S8 | unit for flags, golden and out dir, plus integration for exit code and stderr | [src/args.test.ts](../../../src/args.test.ts), [src/golden.test.ts](../../../src/golden.test.ts), [src/results.test.ts](../../../src/results.test.ts), [src/cli.test.ts](../../../src/cli.test.ts) "main errors (S8)" | covered | Coverage is thorough: flags, line-numbered file errors, an unwritable out dir (no HTTP call) and no leftover `results.json`. The usage-error cases do not check that the out dir was left uncreated. The "no partial results.json" check is only made for the missing-golden and malformed-golden cases. |
| S9 | integration (stub measures peak in flight) | [src/cli.test.ts](../../../src/cli.test.ts) "S9: concurrency is bounded…", [src/runner.test.ts](../../../src/runner.test.ts) "bounds concurrency to 2…" | covered | The test omits `--concurrency`, so it exercises the default of 2. It asserts a peak of exactly 2 and golden order when completion order differs. An explicit `--concurrency` flag value other than 2 (such as 1 or 3) is not exercised through `main`. |

## Gaps and risks
- **Weak assertions:** the notes above list the Then-clauses the integration tests don't check. Most are covered at unit level in `runner.test.ts`.
- **Timing:** `peakInFlight() === 2` and the 200 ms timeout depend on real timers and loopback. They passed here but were not repeated to check for flakiness.
- **No product defects found.**
- **Not run:** `pnpm typecheck` and `pnpm lint` (left for the green checks). I did not run a repeated or parallel stability check. I also did not run `pnpm build` to confirm the `dist/cli.js` shebang that W5 requires.
- **Truncated diff:** the diff was cut off partway through `runner.ts`. I judged tests against the test files and `stub-server.ts`, not the full implementation.
- **Skills:** I did not load `playwright-best-practices`, because this change has no browser tests.

## Commands run
- `pnpm test`: exit 0. 5 files and 77 tests passed (`args` 26, `results` 7, `golden` 14, `cli` 17, `runner` 13).
