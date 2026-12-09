Status: draft

# QA: Score generation — abstention, citations, required mentions

Every scenario in the plan's test allocation has a test at its allocated layer, and no test needed adding or strengthening. I found no product defects. The tests assert observable outcomes, use in-memory fixtures or temp directories with real files, and never touch the network. I wrote no new tests and changed no files.

| Scenario | Layer | Test | Status | Notes |
| -------- | ----- | ---- | ------ | ----- |
| S1 | unit | [src/score.test.ts](../../../src/score.test.ts) "S1: answer to a should-abstain case is a false answer" | covered | Asserts `correct: false`, the `falseAnswers` count, rate and `caseIds`, accuracy 0, the same entry under `byType.unanswerable`, and zero false abstentions. |
| S2 | unit | [src/score.test.ts](../../../src/score.test.ts) "S2: abstention on an answerable case is a false abstention only" | covered | Asserts the false abstention, zero false answers, and accuracy 0. |
| S3 | unit | [src/score.test.ts](../../../src/score.test.ts) "S3: citation to a chunk not retrieved fails and names the chunk" | covered | Asserts `missingChunkIds: ['a.md#9']` and the overall citation figures. |
| S4 | unit | [src/score.test.ts](../../../src/score.test.ts) "S4: partial mentions…" and "S4: mentions are plain substrings, never regexes…" | covered | Covers the 0.5 score from a case-insensitive match. Also covers regex metacharacters taken literally and an empty string counting as matched. |
| S5 | unit | [src/score.test.ts](../../../src/score.test.ts) "S5: abstained responses skip citation and mention checks" | covered | Asserts no citation or mentions result and zero applicable counts. Abstention accuracy is still 1. Malformed `citations` and `retrieved` on an abstained case are ignored. |
| S6 | unit | [src/score.test.ts](../../../src/score.test.ts) "S6: an answerable case must cite an expected source" and "S6: no citations fails when sources are expected…" | covered | Covers failure with `noExpectedSource`, a pass on `operations.md#3`, and the no-citation rules for answerable, ambiguous and abstain-expected cases. |
| S7 | unit | [src/score.test.ts](../../../src/score.test.ts) "S7: failed calls are unscored and listed with reasons" | covered | Asserts the overall and per-type unscored counts, the case list with reason `status_timeout`, and a `null` accuracy for the type. |
| S8 | unit | [src/score.test.ts](../../../src/score.test.ts) "S8: bodies lacking a boolean abstained…" and "S8: malformed chunk entries or answer…" | covered | Six bad body shapes do not crash. The reasons `invalid_chunk_shape` and `answer_not_string` are asserted. |
| S9 | unit | [src/score.test.ts](../../../src/score.test.ts) "S9: overall and per-type figures agree with the per-case section" | covered | Checks overall and per-type figures, the per-case section, and every type listed in `byType`. |
| S9 | integration | [src/score-command.test.ts](../../../src/score-command.test.ts) "writes scores.json and exits 0 for valid input (S9)"; also [src/cli.test.ts](../../../src/cli.test.ts) "score writes scores.json end to end from a stub run" | covered | Real temp files. `scores.json` is written, no `.tmp` file is left, and `--golden` overrides the recorded path. A re-score overwrites the file. The CLI test runs `run` against the stub server, then `score`. |
| S10 | integration | [src/score-command.test.ts](../../../src/score-command.test.ts) "S10 failures exit 1 and write nothing" | covered | Eight cases each exit 1 with a message naming the problem and leave no `scores.json` or `.tmp` file. They are missing results, invalid JSON, wrong shape, unreadable golden, invalid golden, sha256 mismatch, unknown case id, and duplicate case id. |
| S11 | unit | [src/score.test.ts](../../../src/score.test.ts) "S11: rates with nothing to measure are null, not 0 or NaN" | covered | Asserts a `null` false-answer rate, a `null` mention mean, and `null` rates for an empty run. |

Supporting tests I also checked:
- `writeScores` in [src/results.test.ts](../../../src/results.test.ts): atomic write, overwrite, and the old file kept with no temp file when writing fails.
- Usage errors (exit 2) in [src/score-command.test.ts](../../../src/score-command.test.ts) and [src/cli.test.ts](../../../src/cli.test.ts).

## Gaps and residual risk
- **Truncated diff:** I did not read the tail of `src/score.ts` or the README diff, because the diff was truncated. I judged coverage from the tests and the run results.
- **Golden-set encoding:** no score-command test covers a BOM or CRLF golden file. The plan's BOM/CRLF risk is only covered by the `parseCases` tests, which I did not review here.
- **Unscored golden cases:** no test covers a golden case that has no results entry. The plan accepts this and the behaviour is assumed.
- **Real golden set:** nothing runs the score command against `golden/`.
- **Target response shape:** the rag-bot response shape (Q2 and Q3) is unverified against a real target. Tests only prove the assumed mapping.
- **Skill:** these are Vitest unit and integration tests, not Playwright, so I did not load the Playwright skill.

## Commands
- `pnpm test`: exit 0. 10 files and 149 tests passed, including `score.test.ts` (14 tests) and `score-command.test.ts` (16 tests).
- `pnpm typecheck`: exit 0.
- `pnpm lint`: exit 0.
