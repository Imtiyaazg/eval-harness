Status: draft

# Plan: Diff two scored runs (regressions and improvements)

## Approach

I will add `eval-harness diff <baselineRunDir> <newRunDir> [--force]` as two new modules, following the pattern of `score` (`src/score.ts` as the pure core, `src/score-command.ts` as the IO shell).

- **`src/diff.ts` (pure, no IO).** It takes two parsed `scores.json` documents and returns a `DiffDoc`. `parseScores(unknown)` checks only the fields diff needs and returns the typed subset or an error string. `diffScores(baseline, next, { forced })` does the classification and the deltas.
- **`src/diff-command.ts` (IO shell).** It parses arguments, reads both `scores.json` files, runs the hash guard, calls `diffScores`, prints the summary, and writes `diff.json`. It uses the same `{ out, err }` io shape as `ScoreIo`, returns the exit code, and never throws.
- **`src/results.ts`.** Add `writeDiff(runDir, doc)`, a copy of `writeScores` with the names `diff.json` and `diff.json.tmp`. The atomic temp-file-and-rename write is already tested for `writeScores`, so I copy it rather than refactor it. This is a few lines of duplication.
- **`src/cli.ts`.** Dispatch `diff` and add one line to `TOP_USAGE`.

**Rules taken from the spec.**
- **Case pass.** A case passes if it is scored, `abstention.correct` is true, `citation` is absent or `passed` is true, and `mentions` is absent or `score === 1`. The citation and mention checks apply only when present, so a case that abstained correctly passes. A scored case always has `abstention`. If it is somehow missing, treat the case as failing.
- **Classification.** Cases are matched by `caseId`.
  - Present in only one run: `onlyInBaseline` or `onlyInNew`.
  - Present in both but unscored in either: `notComparable`, with both reasons (`null` for the side that was scored).
  - Pass then fail: regression.
  - Fail then pass: improvement.
  - Same result on both sides: unchanged.
- **Deltas.** Each delta is `new - baseline`.
  - A `null` or missing value on either side gives `null`, printed as `-`.
  - A zero result is normalised so that `-0` never appears.
  - Retrieval metrics are `meanHit1`, `meanHit3`, `meanHit5`, `meanMrr` and `meanRecall`, read from `retrieval.overall` and `retrieval.byType`.
  - Generation metrics are `abstention.accuracy`, `citation.rate` and `mentions.mean`, read from `generation.overall` and `generation.byType`.
  - Per-type groups are the union of the type keys on both sides. A group missing on one side gives all-`null` deltas.
- **Exit codes.** 0 on a completed diff, even with regressions. 1 for unusable inputs or a hash mismatch without `--force`. 2 for a usage error.

**Rejected alternatives.**
- **Run `score` implicitly when `scores.json` is missing.** It can need judge credentials and the network. `diff` stays an offline comparison of saved files.
- **Diff from `results.json`.** This would duplicate the scoring logic and need the golden file. The saved scores are the source of truth.
- **Per-case retrieval pass/fail.** `scores.json` stores only retrieval aggregates, and changing its format is out of scope.
- **Exit non-zero on regressions.** Threshold gating is a separate planned capability.
- **Refactor `writeScores` into a generic atomic writer.** This widens the change and touches tested code.

## Data and migration

- No schema change. `scores.json` and `results.json` are read-only inputs.
- **New file `<newRunDir>/diff.json`**, written atomically. A re-diff overwrites it. The baseline directory is never written.
- **`diff.json` shape** (the QA agent may assert on these keys):
  - `baseline`: `{ runId, dir, sha256 }`.
  - `new`: `{ runId, dir, sha256 }`.
  - `forced`: boolean. It is true only when `--force` was given and the hashes differ, so it is false when the hashes match, even with `--force`.
  - `counts`: `{ regressions, improvements, unchanged, notComparable, onlyInBaseline, onlyInNew }`.
  - `regressions` and `improvements`: arrays of `{ caseId, type }`.
  - `notComparable`: array of `{ caseId, type, baselineReason, newReason }`. A reason is `null` when that side was scored.
  - `onlyInBaseline` and `onlyInNew`: arrays of `{ caseId, type }`.
  - `deltas`: `{ overall, byType }`. Each group is `{ retrieval: { meanHit1, meanHit3, meanHit5, meanMrr, meanRecall }, generation: { abstentionAccuracy, citationRate, meanMention } }`, and each value is a number or `null`.
- **`diff.json` ordering.** Case arrays are sorted by `caseId` so that the output is deterministic.
- No migration is needed. The file is new. Run directories are runtime output.

## Server entry points: identity, ownership, expected state

There are no server entry points. This is a local CLI that reads and writes files, and the pack lists auth as absent. The relevant checks are these:

- **Identity and ownership.** Not applicable.
- **Expected state of inputs.** Each directory needs a readable `scores.json` that parses as a JSON object with these fields:
  - a string `golden.sha256`;
  - an array `generation.cases`, where each entry has a string `caseId`, a boolean `scored` and a string `type`;
  - no duplicated `caseId` within a file.

  Anything else exits 1 with a message that names the file. A missing `retrieval` block or missing groups are tolerated and give `null` deltas. `runId` defaults to `''` if it is not a string.
- **Hash guard.** The hashes are compared before any write. A mismatch without `--force` exits 1, names both hashes, and writes nothing.
- **Data handling.** `scores.json` content is data only. It is never evaluated, and its strings are printed only as case ids, types and reasons. Error messages carry paths and error codes, not file content. Hashes are not secrets, so they may appear in the message.
- **Write path.** The only write is `<newRunDir>/diff.json`, through a temp file and a rename. On failure the temp file is removed and the command exits 1.

## Risks and assumptions

**Risks**
- The retrieval shape in `scores.json` is now confirmed from `src/retrieval-metrics.ts` and `score-command.ts`. It is `retrieval.overall` and `retrieval.byType`, each a `Group` with the five `mean*` fields typed `number | null`. `retrieval.byType` has only the types present in a run, whereas `generation.byType` has all `CASE_TYPES`. The union of keys handles this.
- A case's `type` could differ between the two runs only if the golden file differed, which needs `--force`. The new run's type is used for reporting.
- Per-case judgement uses only the three stored checks. A change in retrieval alone will not show as a case regression. It appears only in the aggregate deltas.

**Assumptions**
- The spec's open-question answers 1 to 7 are final, as proposed.
- `--force` with equal hashes proceeds silently, with `forced: false` and no warning.
- Argument parsing follows `parseArgs` in `score-command.ts`. It requires exactly two positional directories. Any `--` flag other than `--force`, a repeated `--force`, an empty argument, or a wrong number of directories gives exit 2 and prints `DIFF_USAGE` to stderr. `DIFF_USAGE` is `usage: eval-harness diff <baselineRunDir> <newRunDir> [--force]`.
- The two directories may be the same path. This is a valid identical-run diff, and it writes `diff.json` there.
- Deltas print with `toFixed(3)`, and a `null` prints as `-`, as in the `num` helper in `score-command.ts`. That helper is not exported, so I write a small local one. `diff.json` keeps full precision.
- The pack's statement that nothing is implemented is stale. I leave the pack alone, because editing it is outside this plan, and the final report should note it.

## Work items

| Id | Work item | Files | Depends on | Complexity | Done when |
| -- | --------- | ----- | ---------- | ---------- | --------- |
| W1 | Add `writeDiff(runDir, doc)`, an atomic write of `diff.json` through `diff.json.tmp`, mirroring `writeScores` | `src/results.ts`, `src/results.test.ts` | - | simple | Unit tests show it writes `diff.json`, overwrites an existing one, and on failure leaves the old file and no `.tmp`. `pnpm typecheck && pnpm lint && pnpm test` is green. |
| W2 | Pure core `src/diff.ts`. Add `parseScores` (shape check, duplicate case ids), `isPassing`, `diffScores` (classification, deltas overall and per type with the union of types, `-0` normalised, sorted case arrays) and the `DiffDoc` types | `src/diff.ts`, `src/diff.test.ts` | - | complex | Unit tests cover the pass and fail rules, all five case classes, null deltas, the per-type union, identical input giving zero deltas and no changes, and invalid shapes returning an error. Typecheck, lint and tests are green. |
| W3 | `src/diff-command.ts` with `runDiff(args, io)`. Parse arguments, read both files, run the hash guard and the `--force` warning, print the summary (counts, delta table, regression and improvement ids, not-comparable and only-in lists), call `writeDiff`, and return the exit code | `src/diff-command.ts`, `src/diff-command.test.ts` | W1, W2 | complex | Tests with temp directories prove exit codes 0, 1 and 2. They also show `diff.json` is written only on success, `forced` and both hashes are recorded, no `.tmp` is left, and the baseline directory is byte-identical afterwards. Typecheck, lint and tests are green. |
| W4 | Wire `diff` into `main` in `src/cli.ts` and add a `diff` line to `TOP_USAGE`. Add an end-to-end CLI test that runs `diff` on two fixture-scored runs, and update the README command list if it lists commands | `src/cli.ts`, `src/cli.test.ts`, `README.md` | W3 | simple | `main(['diff', a, b], io)` returns 0 and prints the summary. The unknown-subcommand usage text lists `diff`. The green check passes. |

## Test allocation

Scenarios S1 to S10 are tested with fixture `scores.json` files written to temp directories. No network or judge is used. Each scenario's pure logic is covered in `diff.test.ts` and its command behaviour in `diff-command.test.ts`. The table names the main layer and work item.

| Scenario | Layer | Work item |
| -------- | ----- | --------- |
| S1 | unit | W2 |
| S2 | unit | W2 |
| S3 | integration | W3 |
| S4 | unit | W2 |
| S5 | unit | W2 |
| S6 | unit | W2 |
| S7 | unit | W2 |
| S8 | integration | W3 |
| S9 | integration | W3 |
| S10 | integration | W3 |

S10's temp-file check also relies on W1. One end-to-end test of `main` in `src/cli.test.ts` (W4) re-confirms S1 and S3 through the real CLI entry.
