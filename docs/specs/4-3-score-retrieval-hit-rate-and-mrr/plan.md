Status: draft

# Plan: Score retrieval, hit rate and MRR (run 4-3-score-retrieval-hit-rate-and-mrr)

## Approach

Scoring is added as a pure computation core plus a thin command, following the existing `validate` pattern: `runX(args, io, deps)` returns an exit code, `cli.ts` dispatches, and file reads are injectable.

What exists today, traced from the source:
- `src/cases.ts` has `parseCases(text)` and `GoldenCase` with `id`, `type`, `expectedSources` and `shouldAbstain`. The score command reuses it for the golden file.
- `src/validate-command.ts` supplies the `Io` type, `ReadFile` and exit-code conventions (0 ok, 1 invalid input, 2 usage). `src/cli.ts` dispatches commands.
- Nothing exists for the run command, `results.json`, a scores module or `retrieved`. The spec's "earlier work items" are not in the repo. Scenarios S1-S9 are all new code.

Approach:
1. `src/retrieval-metrics.ts` is a pure module. Per case it computes hit@1/3/5, reciprocal rank and (when multi-chunk) recall. It also aggregates overall and per `type` into a `ScoresReport`.
2. `src/results.ts` defines the minimal `results.json` contract this command consumes and a validating reader. It treats all content as data, checks shapes only, and never evaluates it.
3. `src/score-command.ts` has `runScore(args, io, deps)`. It reads and validates everything first, computes, and only then writes `scores.json` and prints the table. Any failure exits 1 before any write, so no partial `scores.json` appears (S9).
4. `src/cli.ts` gets a `score <runDir>` branch and a usage line.

Case `type` comes from the golden file, the authoritative source, joined to results by case `id`. A `type` in `results.json` is ignored if present. This avoids two sources for one fact.

Metric rules (spec business rules):
- Match by exact string equality.
- Rank is 1-based.
- Reciprocal rank (RR) scans the full `retrieved` list.
- hit@k looks at the first k items. A list shorter than k just has fewer chances (open question 1: missing ranks count as not found).
- Recall is distinct expected sources found in the top 5, divided by the number of expected sources. It is computed only when there are two or more expected sources.
- Classification order is error first, then skipped (empty `expectedSources`), then scored. An errored case is never counted as skipped or zero.
- Means are over scored cases only, and a group with none reports `null`. Mean recall uses only multi-chunk scored cases and is `null` if there are none.

Rejected alternatives:
- Add a database or a dashboard. Both are absent capabilities and not needed.
- Build the run command and its `results.json` writer here. This is out of scope. The reader is kept small and the contract is recorded under Assumptions.
- Take `type` from `results.json`. The spec's assumed schema is unverified, and the golden file is human-written and authoritative.
- Normalise source strings. The spec says exact match (open question 2).
- Add a CLI or table library. Hand-formatted padded columns are enough.
- Fail the command on low scores. Thresholds are a separate capability (open question 4).

## Data and migration

There is no migration. The only new artefact is `<runDir>/scores.json`, overwritten on re-run (open question 5). `results.json` and the golden file are read only and never written.

Assumed input contract for `results.json`, validated by `src/results.ts`:
```
{ "goldenPath": string,
  "cases": [ { "id": string, "status": "ok" | "error", "retrieved"?: [ { "source": string } ] } ] }
```
- For `status: "ok"`, `retrieved` must be an array of objects with a string `source`.
- For `status: "error"`, `retrieved` is ignored.
- Extra fields are ignored.
- Duplicate ids in `results.json` are invalid input.

Shape of `scores.json`:
```
{ "runDir": string, "goldenPath": string,
  "cases": [ { "id", "type", "status": "scored"|"skipped"|"error",
               "hit1","hit3","hit5","rr","recall" (null unless scored; recall null unless multi-chunk) } ],
  "overall": Group, "byType": { "<type>": Group } }
Group = { "scored": n, "skipped": n, "errors": n,
          "meanHit1","meanHit3","meanHit5","meanMrr","meanRecall" (number | null),
          "recallCases": n }
```
`byType` has an entry for every type present in `results.json` after the join. The table prints the same group figures with `-` for null.

## Server entry points: identity, ownership, expected state

There are no server entry points. This is a local CLI that makes no HTTP calls and has no auth. The checks that stand in for them:
- **Identity and ownership:** not applicable. The only trust boundary is local files.
- **Expected state:**
  - `runDir` exists and is a directory, and `results.json` exists, parses and matches the contract.
  - The golden file at `goldenPath` is readable and `parseCases` returns no errors.
  - Every results case id exists in the golden file. Golden cases not run are ignored (open question 3).
  - Any violation prints a message naming the problem on stderr and exits 1 with no write.
- **Safety:** `retrieved[].source` values are only compared as strings. They are never executed, interpolated into paths or shell, or treated as instructions. Table output prints them nowhere, only ids and numbers.

## Risks and assumptions

- **Unverified schema.** The `results.json` contract is assumed because no run command exists. If the real format differs, only `src/results.ts` and its fixtures change. The metrics and aggregation are independent of it.
- **Relative golden path.** A relative `goldenPath` is resolved against the process working directory. This is the most conservative reading, and an absolute path is used as is. The reader is the only place that does this.
- **Error cases not in the golden file.** An errored case whose id is not in the golden file is also invalid input, for consistency with open question 3.
- **Rounding.** Means in `scores.json` are unrounded numbers. The table shows 3 decimal places.
- **Small groups.** Counts appear beside every mean, because small groups give noisy means.
- **Atomic write.** Computing everything before the single `writeFileSync` keeps S9 "no `scores.json`" true. A write failure also exits 1 with a message.
- **Golden data.** Golden files are never modified. Tests use fixtures under `test/fixtures/` only.
- **No new dependencies.** Only `node:fs` and `node:path` are used.

## Work items

| Id | Work item | Files | Depends on | Complexity | Done when |
| -- | --------- | ----- | ---------- | ---------- | --------- |
| W1 | Pure retrieval metrics and aggregation: per-case hit@1/3/5, RR, recall (multi-chunk only), classification into scored/skipped/error, and overall plus per-type groups with null means for empty groups | `src/retrieval-metrics.ts` | - | complex | S1-S7 unit tests pass; exported types match the `scores.json` shape above; `pnpm typecheck && pnpm lint` clean |
| W2 | `results.json` contract types and validating reader that returns typed data or a named error and never throws on malformed content | `src/results.ts` | - | complex | A valid fixture parses; each malformed shape (not JSON, missing `goldenPath`, bad `cases`, bad `status`, bad `retrieved`, duplicate id) yields a distinct message |
| W3 | `runScore` command: validate args, read `runDir`, `results.json` and golden through injectable fs, join by id, call W1, write `scores.json`, print the table, return 0/1/2. Wire `score <runDir>` and the usage line into `cli.ts` | `src/score-command.ts`, `src/cli.ts` | W1, W2 | complex | S8 and S9 tests pass; the missing-`runDir`, missing-file, bad-golden and unknown-id paths exit 1 with no `scores.json`; `results.json` and the golden file are byte-identical after a run; the `cli.test.ts` usage expectation is updated if needed |
| W4 | Test fixtures: a run directory with a mix of case types, ok and error cases, an unanswerable case and a multi-chunk case, plus a golden file; malformed-run variants | `test/fixtures/score/**` | W2 | simple | Fixtures are loadable by the W2 reader and the golden parser; no existing golden file is modified |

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
| S8 | integration | W3 |
| S9 | integration | W3 |

Scenario notes:
- S5 and S6 are also asserted once at the command level in W3 (the skipped and error counts appear in the table and `scores.json`).
- The integration layer uses `runScore` against the W4 fixtures in a temp directory. It uses Vitest, with no network and no judge.
