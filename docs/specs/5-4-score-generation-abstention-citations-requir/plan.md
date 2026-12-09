Status: draft

# Plan: Score generation — abstention, citations, required mentions

## Approach

This is the first plan for this run, so nothing has been revised.

Add an `eval-harness score <run-dir> [--golden <path>]` subcommand. It is built from two new modules:

- **`src/score.ts`** is pure and does no I/O. `scoreRun(results, goldenCases)` classifies each case as scored or unscored. It applies the abstention, citation and mention checks and aggregates overall and per `type`. It returns a `ScoresDoc`.
- **`src/score-command.ts`** does the I/O.
  - It parses args.
  - It reads and validates `results.json`.
  - It loads the golden set.
  - It checks the golden sha256 and case ids, calls `scoreRun`, writes `scores.json` atomically, and returns an exit code.
  - It never throws.
- **`src/cli.ts`** gets one new dispatch branch and a usage line.
- **`src/results.ts`** gets `writeScores(runDir, doc)`. It writes a temp file, then renames it, as `writeResults` does. It overwrites an existing `scores.json` so a re-score works.

**Trace of the existing code.** There are two different `GoldenCase` types:

- `src/golden.ts` exports `{id, question}` plus `loadGolden`. `loadGolden` computes the sha256 over the raw bytes, and `run` records that hash in `results.json`.
- `src/cases.ts` exports the full `GoldenCase` (`type`, `expectedSources`, `shouldAbstain`, `mustMention`) and `parseCases(text)`.

Scoring needs both the hash and the full cases. `score-command.ts` therefore reads the golden file bytes once, hashes them with `node:crypto` sha256, decodes them as UTF-8, and calls `parseCases` on the text. It does not change `golden.ts` or `loadGolden`, and it does not touch `golden/`. The same hashing approach as `loadGolden` guarantees the hashes are comparable.

**`scores.json` shape.** The generation checks live under the `generation` key, so retrieval figures can be added beside them later (Q6).

```
{ runId, golden:{path,sha256},
  generation:{
    overall: Group, byType:{<type>: Group},
    cases:[{caseId,type,scored,abstention?,citation?,mentions?,unscoredReason?}],
    unscored:{count, byType:{<type>:n}, cases:[{caseId,type,reason}]} } }
Group = { scored, unscored,
  abstention:{ correct, accuracy, shouldAbstain, falseAnswers:{count,rate,caseIds},
               shouldAnswer, falseAbstentions:{count,rate,caseIds} },
  citation:{ checked, passed, rate },
  mentions:{ applicable, mean } }
```

All rates and means are `null` when the denominator is 0. `byType` lists every type in `CASE_TYPES`, with zero counts and `null` rates where a type has no cases.

**Per-case rules (spec rules 1–9):**
- A case is scored only if `status === 'ok'` and `body.abstained` is a boolean.
- For an answered case, every `citations[]` and `retrieved[]` entry must be an object with a string `chunkId`. If one is not, the case is unscored with a reason (Q3).
- An abstained case skips the citation and mention checks, so its chunk shapes are never inspected. This is an assumption.
- The source match lives in one exported function, `chunkMatchesSource(chunkId, source)`. It returns true for an exact match, or when the text before the first `#` equals the source (Q2).
- Mention matching lowercases both sides and uses `String.includes`. It never builds a regex.
- Citation failures record `missingChunkIds` (the offending ids) and `noExpectedSource`.

**Failures that stop the command.** Each exits 1, prints an error and writes no `scores.json`:
- `results.json` is missing, is not valid JSON, or has the wrong shape (no `golden.sha256` string, no `cases` array, or an entry without a string `caseId`/`status`).
- The golden file is unreadable or invalid.
- The golden sha256 differs from the one recorded in `results.json`.
- A results `caseId` is not in the golden set.
- A `caseId` is duplicated in `results.json`. This is an assumption.

A usage error exits 2, consistent with `run`. Success exits 0, with no thresholds (Q5). Stdout prints a one-line summary and the `scores.json` path.

**Rejected alternatives:**
- *Extend `golden.ts`/`loadGolden` to return the full cases.* This would change the `run` path and its tests for no gain. A separate read in the score command is smaller. The cost is reading the golden file twice across the two commands, which is acceptable.
- *Merge scores into `results.json`.* The spec puts this out of scope and it would mutate raw data.
- *Count failed or malformed cases as wrong.* The spec rejects this (Q4).
- *A regex or glob match for mentions or sources.* This is unsafe with untrusted content and not needed.

## Data and migration

- No migration. `scores.json` is a new file written next to `results.json`. `results.json` and `golden/` are never modified.
- The `scores.json` shape is above.
- No new dependencies. The plan uses only `node:fs/promises`, `node:crypto` and `node:path`.

## Server entry points: identity, ownership, expected state

There are no server entry points. The CLI only reads local files and makes no HTTP calls. There is no identity or ownership model in this CLI. Expected-state constraints are enforced as input checks:
- The golden sha256 must equal the recorded one.
- Every results case id must exist in the golden set.
- The run directory must hold a valid `results.json`.

Response bodies are untrusted data. They are compared as strings and never executed, never used to build patterns, and never used as paths. Error messages must not echo whole response bodies. Echoing a `chunkId` in the per-case detail is fine, because that is the spec's S3.

## Risks and assumptions

- **Assumption:** the shape of the entries in `citations[]` and `retrieved[]`, the format of `chunkId`, and the location of `abstained` follow Q2 and Q3 of the spec. They are unverified against a real rag-bot response. A wrong guess shows up as unscored cases or false citation failures. `chunkMatchesSource` isolates the mapping in one place.
- **Assumption:** chunk-id shape is validated only for answered cases, because abstained cases skip the citation check.
- **Assumption:** a golden case with no results entry is silently left out of the figures. Only the reverse direction is an error. `caseCount` and the unscored list make this visible.
- **Assumption:** a duplicate `caseId` in `results.json` exits 1.
- **Assumption:** a relative golden path recorded in `results.json` resolves against the current working directory. `--golden` overrides it.
- **Risk:** `parseCases` is expected to handle a BOM and CRLF the same way `loadGolden` does. W2 must check this against `src/cases.ts` and its tests. If `parseCases` differs, W2 must handle it in the score command without changing the hash.
- **Risk:** the real golden set has no `mustMention`, so the mention mean is `null` there. This is correct and tested (S11 style).
- **Risk:** the case-insensitive substring match can pass a negated sentence. The spec accepts this.
- `parseCases` returns errors, not exceptions. Any parse error stops the command with an error that names the line.

## Work items

| Id | Work item | Files | Depends on | Complexity | Done when |
| -- | --------- | ----- | ---------- | ---------- | --------- |
| W1 | Pure scoring module: types, `chunkMatchesSource`, per-case classification (scored/unscored with reason), abstention, citation and mention checks, grouping overall and per `type`, null-rate handling, `scoreRun` returning `ScoresDoc`. Unit tests are written first for each rule. | `src/score.ts`, `src/score.test.ts` | - | complex | `pnpm test` passes the `score.test.ts` cases for S1–S9 and S11 using in-memory fixtures. `pnpm typecheck` and `pnpm lint` pass. |
| W2 | Score command: args (`<run-dir>`, optional `--golden`, usage error exit 2), read and shape-check `results.json`, read golden bytes, sha256 check, `parseCases`, unknown or duplicate case id check, call `scoreRun`, write `scores.json` atomically via `writeScores`, summary line, exit codes. Add `writeScores` to `results.ts`. | `src/score-command.ts`, `src/score-command.test.ts`, `src/results.ts`, `src/results.test.ts` | W1 | complex | Temp-dir tests show that valid input writes `<run-dir>/scores.json` and exits 0. Each S10 failure exits 1, prints an error naming the problem, and leaves no `scores.json` or `.tmp` file. A re-score overwrites the file. |
| W3 | Wire `score` into the CLI: dispatch branch, `TOP_USAGE` line, pass-through of io. | `src/cli.ts`, `src/cli.test.ts` | W2 | simple | `main(['score', dir], io)` writes `scores.json` end to end from a `run` output produced by the stub server. `run`, `validate` and unknown-subcommand behaviour is unchanged. |
| W4 | README: document `score`, the `scores.json` shape, the unscored reasons, and the Q2/Q3 assumptions. | `README.md` | W3 | simple | The README section matches the implemented flags and the output shape. `pnpm typecheck && pnpm lint && pnpm test` is green. |

## Test allocation

| Scenario | Layer | Work item |
| -------- | ----- | --------- |
| S1 | unit | W1 |
| S2 | unit | W1 |
| S3 | unit | W1 |
| S4 | unit | W1 |
| S5 | unit | W1 |
| S6 | unit | W1 |
| S7 | unit | W1 |
| S8 | unit | W1 |
| S9 | unit | W1 |
| S9 | integration | W2 |
| S10 | integration | W2 |
| S11 | unit | W1 |

Integration tests use temp directories and real files. Where an end-to-end pass through `main` is added (W3), it uses the existing stub server and never the network.
