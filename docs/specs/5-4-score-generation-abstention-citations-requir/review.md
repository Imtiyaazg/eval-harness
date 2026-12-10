Status: draft

# Review: 4 - Score generation: abstention, citations, required mentions

Loop 0 of 2. Each reviewer's findings, verbatim. A reply without "Verdict: pass" counts as changes needed.

## Reviewer

Verdict: pass

No P0 or P1 findings. I read `src/score.ts` in full. The rest of the review relies on the diff and `qa.md`. I ran no commands. The gate results (`pnpm typecheck`, `pnpm lint`, `pnpm test`) come from `status.md` and `qa.md`, and I did not re-run them.

## Findings

**P3: An answered case with malformed chunks drops out of the abstention rates**
- Scope: code, and it is the behaviour the spec accepts (Q3/Q4).
- Evidence: [src/score.ts](../../../src/score.ts) lines 118–121. `scoreCase` computes `abstention` first, then returns `unscored('invalid_chunk_shape')` or `unscored('answer_not_string')` for an answered case. The abstention result is thrown away.
- Consequence: a bot that answers a `shouldAbstain: true` case with malformed `citations` is not counted as a false answer. A target that ships a broken chunk shape could hide false answers. It shows up only as an unscored count.
- Fix, optional: keep `abstention` on the unscored-for-chunks cases and count them for abstention only. Alternatively, leave it and make the README say that unscored cases hide false answers. The unscored count is already visible, so I would not block on this.
- Regression scenario: a `shouldAbstain: true` case, answered, with `citations: [{id:'x'}]`. Assert whichever behaviour you pick.
- Confidence: strongly supported by the code.

**P3: Scoring skips a results entry whose id is missing from the golden set**
- Scope: code.
- Evidence: [src/score.ts](../../../src/score.ts) `scoreRun`: `if (golden) cases.push(...)`.
- `runScore` rejects unknown ids before scoring, so this is unreachable through the command. The JSDoc states the contract. This is fine, and I mention it only because `scoreRun` is exported.

## Security
- **Untrusted target content:** answers and `chunkId`s are only compared. `String.includes` and `===` are the only operations, so there is no regex, no path use and no execution. `mustMention` comes from the golden file, which is trusted human input.
- **`golden.path` in `results.json`:** it is attacker-influenceable, but it is only read, and the sha256 must match the recorded value before parsing. Errors echo the path and hashes, not response bodies.
- **Write path:** `scores.json` is written to a fixed name inside the run dir. It goes through a temp file and a rename, and the temp file is removed on failure. There are no network calls, no new dependencies, and no secrets.
- **Object keys:** `byType` is keyed by the `CASE_TYPES` constant, not by input, so there is no prototype-key risk.
- **Not checked:** I did not trace the `parseCases` BOM/CRLF behaviour in `src/cases.ts`.

## Correctness checks
- The abstention `kind` logic is right: not correct and abstained means a false abstention, not correct and answered means a false answer.
- Rates return `null` when the denominator is 0. Rule 5's vacuous pass and `needsSource` match the spec. Mention scoring uses a lowercase `includes`, and an empty string counts as matched.
- `byType` lists all types.
- Duplicate ids, unknown ids and sha mismatch each exit 1 with no output file.

## Validation gaps
- No test covers a BOM or CRLF golden file through `score`.
- No test covers a golden case with no results entry. The plan assumes it is silently omitted, so the figures cover fewer cases than the golden set, and only `scores.json` shows it.
- Nothing runs `score` against the real `golden/` set.
- The rag-bot response shape (Q2/Q3) is unverified.

Reviewed: `src/score.ts`, `src/score-command.ts`, `src/results.ts`, `src/cli.ts`, the tests (from the diff), the README and the handoff docs.
