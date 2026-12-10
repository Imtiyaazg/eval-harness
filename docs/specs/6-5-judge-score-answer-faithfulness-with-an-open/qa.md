Status: draft

Every scenario already has a test at its allocated layer, and every test is sound. I added and changed no tests.

| Scenario | Layer | Test | Status | Notes |
| -------- | ----- | ---- | ------ | ----- |
| S1 | unit | [src/judge-score.test.ts](../../../src/judge-score.test.ts) – `S1: records a valid verdict with its reason` | covered | Asserts the full stored result (faithful, matchesReference, reason) using the scripted fake. |
| S2 | unit | [src/judge-score.test.ts](../../../src/judge-score.test.ts) – `S2: malformed twice gives judge-error after exactly 2 calls` | covered | The script holds a valid third response, so the test proves no third call is made. `judgeRun` has a separate test that excludes the error case from the means. |
| S3 | unit | [src/judge-score.test.ts](../../../src/judge-score.test.ts) – `S3: malformed then valid recovers` | covered | Asserts status ok and 2 prompts. The wrong-type cases and the null/array/string JSON cases add boundary coverage. Mean inclusion is asserted in the `judgeRun` mixed test. |
| S4 | unit | [src/judge.test.ts](../../../src/judge.test.ts) – `buildJudgePrompt` tests | covered | Checks the answer and each chunk inside quoted `BEGIN DATA` blocks, the ignore-instructions line in both the system and user text, and that embedded quotes cannot close a block. |
| S5 | integration | [src/score-command.test.ts](../../../src/score-command.test.ts) – `exits 2 naming the missing variable…`; [src/cli.test.ts](../../../src/cli.test.ts) – `score --judge with missing config…` | covered | Covers an unset variable and a whitespace-only value. It asserts exit code 2, the variable name in the error, no key value, zero provider builds and prompts, and exit 2 even though no `results.json` exists. The CLI test uses a stub server and asserts zero HTTP requests. |
| S6 | integration | [src/score-command.test.ts](../../../src/score-command.test.ts) – `never lets the key reach output, errors or scores.json`, `redacts the key from a provider construction failure`; [src/openrouter-judge.test.ts](../../../src/openrouter-judge.test.ts) – key-absence test; [src/judge-config.test.ts](../../../src/judge-config.test.ts) | covered | The key is scanned in stdout, stderr and `scores.json` after failed judge calls. The HTTP-level test shows the key only in the Authorization header and not in the URL, body or error (including its cause). The stub echoes the key in its error bodies, so that test would catch a leak. |
| S7 | integration | [src/score-command.test.ts](../../../src/score-command.test.ts) – `without --judge makes no judge calls…` | covered | Uses an empty env. It asserts zero provider builds, zero prompts, no `judge` key and no "judge" text in the output. |
| S8 | integration | [src/openrouter-judge.test.ts](../../../src/openrouter-judge.test.ts) – 429/500/503 retry tests, two-failure category tests, 400 no-retry | covered | Runs against the real stub server. Asserts exactly 2 requests after a retry, 2 requests and the right category after two failures, and 1 request for a 400. |
| S9 | integration | [src/openrouter-judge.test.ts](../../../src/openrouter-judge.test.ts) – `treats an aborted slow response…`, `throws a timeout category when both attempts time out` | covered | The timeout is shortened to 50 ms through an injected option. The 30 s default is not asserted, so the exact value is untested. |
| S10 | unit | [src/judge-score.test.ts](../../../src/judge-score.test.ts) – `S10: skips abstained, failed and answerless cases…` | covered | Covers abstained, `http_error`, no-answer and unknown-case entries. It asserts zero prompts, no verdicts, and null means. |

Remaining gaps, none blocking:
- The 30 s default timeout value is not asserted.
- The rag-bot field `body.retrieved[].text` is an unverified assumption, and a test covers only the omit-when-missing path.
- No test makes real OpenRouter calls, by design.

Commands run:
- `pnpm test` ran in the repo state under review: 16 files, 225 tests, all passed.
- I did not run `pnpm typecheck` or `pnpm lint`, since I changed no files. The green-checks stage covers them.
