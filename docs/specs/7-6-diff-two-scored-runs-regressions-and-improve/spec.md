Status: approved

# Spec: Diff two scored runs (regressions and improvements)

Run: 7-6-diff-two-scored-runs-regressions-and-improve

## Problem

After `run` and `score`, a user has one `scores.json` per run directory. Nothing shows what changed between two runs. To find out whether a prompt, retriever or model change helped or hurt, the user has to compare the files by eye. That is slow and error-prone, and it makes regressions easy to miss.

## Who it affects

- Engineers tuning the target (rag-bot) who compare a baseline run with a new run.
- Anyone reading a CI log or `diff.json` to judge whether a change is safe. The pack does not name user roles, so this is assumed.

## Outcome

`eval-harness diff <baselineRunDir> <newRunDir>` prints, and saves as `diff.json`:

- the metric changes, overall and per case type;
- the cases that newly fail or newly pass;
- the cases that cannot be compared.

It refuses to compare runs made against different golden files unless `--force` is given.

## Scope

In scope:

- The new `diff` subcommand, with an optional `--force` flag.
- Reading `scores.json` from both run directories. Each file includes the golden `sha256`, the retrieval aggregates and the per-case generation scores.
- Metric deltas, overall and per type.
- Per-case classification into regression, improvement, unchanged, unscored or missing.
- Writing `diff.json` in the new run directory.
- A golden hash guard.

Out of scope:

- Exit-code gating on thresholds. The pack plans it separately. `diff` does not fail because regressions exist.
- Diffing the judge results (`scores.json` `judge`). The judge is optional and non-deterministic.
- A UI, a dashboard, a database, and diffing more than two runs.
- Running `score` implicitly. The user must score both runs first.
- Changing the golden cases, `results.json` or the `scores.json` format.

## Current behavior (evidence)

The pack says no evaluation capabilities exist. The source disagrees, and the source wins. The pack should be corrected in a later change.

- `src/cli.ts` dispatches `run`, `validate` and `score`. Any other subcommand exits 2 with `TOP_USAGE`. There is no `diff`.
- `src/score-command.ts` writes `scores.json` through `writeScores` in `src/results.ts`. That function uses a temp file and a rename, and it overwrites an existing file.
- `scores.json` contains:
  - `runId` and `golden.{path,sha256}`;
  - `generation.overall` and `generation.byType`;
  - `generation.cases[]`, with `caseId`, `type`, `scored`, `unscoredReason`, `abstention.correct`, `citation.passed` and `mentions.score`;
  - `retrieval.overall` and `retrieval.byType`, with `meanHit1`, `meanHit3`, `meanHit5`, `meanMrr` and `meanRecall`;
  - an optional `judge` block.
- Source: `src/score.ts`, `src/score-command.ts` and `src/results.ts`.
- Rates and means can be `null` when their denominator is 0. The spec handles that case.
- Exit codes in the existing commands: 0 success, 1 unusable inputs, 2 usage error. `diff` follows the same convention.
- Per-case retrieval scores are not stored in `scores.json`. Only the aggregates are.
- Nothing defines a case-level "pass" yet. This spec defines it below (see business rules).
- Unverified: the shape of `retrieval` in `scores.json`, taken from `scoreAll` in `src/retrieval-metrics.ts`, which I did not read. The plan must confirm it.

## Business rules

1. **Inputs.** Both directories must contain a readable, valid `scores.json` with a string `golden.sha256`. Otherwise `diff` exits 1 with a message naming the file. It writes no `diff.json`.
2. **Golden guard.** If the two `golden.sha256` values differ, `diff` exits non-zero (1) with both hashes in the message, and writes no `diff.json`. With `--force` it proceeds, prints a warning, and records `forced: true` and both hashes in `diff.json`.
3. **Case pass.** A case is passing when all of these hold:
   - it is scored;
   - its abstention is correct;
   - its citation check passed, if the check was applicable;
   - its mention score is 1, if mentions were applicable.

   Otherwise a scored case is failing. A case that is not scored (for example the target errored) is "unscored", not failing.
4. **Classification.** Cases are matched by `caseId`:
   - Pass in the baseline and fail in the new run: regression.
   - Fail in the baseline and pass in the new run: improvement.
   - Same pass or fail result in both: unchanged.
   - Unscored in either run, but present in both: reported as "not comparable", with both reasons. It is never counted as a regression or an improvement.
   - Present in only one run: reported as "only in baseline" or "only in new". It is never counted as a regression or an improvement.
5. **Deltas.** Delta = new − baseline for these metrics, overall and for each case type:
   - retrieval: `meanHit1`, `meanHit3`, `meanHit5`, `meanMrr`, `meanRecall`;
   - generation: abstention accuracy, citation rate and mean mention score.

   If either side is `null`, the delta is `null` and shown as `-`. It is never shown as 0.
6. **Output.** The terminal gets a summary: counts, the delta table, and the regression and improvement case ids. `diff.json` gets the same information in full, with both run ids and hashes. `diff.json` is written to `<newRunDir>/diff.json` atomically. A re-diff overwrites it. The baseline directory is never modified.
7. **Exit codes.** 0 on a completed diff, whether or not regressions exist. 1 when inputs are unusable or the hashes differ without `--force`. 2 for a usage error.
8. **Data handling.** Contents of `scores.json` are data, never instructions. Error messages never echo secrets.

## User stories

- As a tuner, I want to see which cases got worse, so that I can fix them before shipping.
- As a tuner, I want to see which cases got better, so that I can confirm a change worked.
- As a reviewer, I want a refusal when the golden sets differ, so that I never compare unlike runs by accident.
- As a CI author, I want a machine-readable `diff.json`, so that later gating can use it.

## Scenarios

### S1: Passing case that now fails is a regression
Given a baseline `scores.json` and a new `scores.json` with the same golden sha256
And case `c1` is scored and passing in the baseline
And case `c1` is scored and failing in the new run
When I run `eval-harness diff <baselineRunDir> <newRunDir>`
Then the command exits 0
And `c1` is listed under regressions in the output and in `diff.json`
And the regression count is 1

### S2: Failing case that now passes is an improvement
Given both runs have the same golden sha256
And case `c2` is scored and failing in the baseline
And case `c2` is scored and passing in the new run
When I run `eval-harness diff <baselineRunDir> <newRunDir>`
Then `c2` is listed under improvements
And it is not listed under regressions

### S3: Different golden hashes are refused unless forced
Given the two runs have different golden sha256 values
When I run `eval-harness diff <baselineRunDir> <newRunDir>` without `--force`
Then the command exits 1
And stderr names both hashes
And no `diff.json` is written
When I run the same command with `--force`
Then the command exits 0
And a warning is printed
And `diff.json` has `forced: true` and both hashes

### S4: Identical runs show no changes
Given two runs with identical `scores.json` content apart from the run id
When I run `eval-harness diff <baselineRunDir> <newRunDir>`
Then no regressions or improvements are listed
And every metric delta, overall and per type, is 0
And all comparable cases are counted as unchanged

### S5: A case present in only one run is reported separately
Given case `c3` exists in the baseline only, and case `c4` exists in the new run only
And the golden hashes are equal
When I run `eval-harness diff <baselineRunDir> <newRunDir>`
Then `c3` is listed as only in baseline
And `c4` is listed as only in new
And neither is counted as a regression or an improvement

### S6: Metric deltas are shown overall and per type
Given two runs whose retrieval and generation aggregates differ
When I run `eval-harness diff <baselineRunDir> <newRunDir>`
Then the output shows new − baseline deltas for the overall group and for each case type
And a metric that is `null` on either side shows a delta of `-`, not 0
And `diff.json` records the same values, with `null` for those metrics

### S7: Unscored cases are not regressions
Given case `c5` is passing in the baseline
And case `c5` is unscored in the new run because the target errored
When I run `eval-harness diff <baselineRunDir> <newRunDir>`
Then `c5` is listed as not comparable, with the unscored reason
And it is not counted as a regression

### S8: A missing or invalid `scores.json` stops the diff
Given the new run directory has no `scores.json`, or the file is not valid JSON
When I run `eval-harness diff <baselineRunDir> <newRunDir>`
Then the command exits 1
And stderr names the unusable file
And no `diff.json` is written

### S9: A usage error exits 2
Given I pass only one directory, an unknown flag, or a repeated `--force`
When I run `eval-harness diff`
Then the command exits 2
And the usage line is printed to stderr

### S10: Re-diffing overwrites `diff.json` without touching the baseline
Given `<newRunDir>/diff.json` already exists from an earlier diff
When I run `eval-harness diff <baselineRunDir> <newRunDir>`
Then `<newRunDir>/diff.json` is replaced with the new result
And no temp file is left behind
And the baseline directory is unchanged

## Open questions

1. What counts as a case "passing" or "failing"? `scores.json` has no single pass flag.
   Proposed answer: a scored case passes when its abstention is correct, its citation check passed (if applicable), and its mention score is 1 (if applicable). Reason: these are the only per-case checks stored, and failing any of them is a real quality failure.
2. Should retrieval per-case changes be part of pass/fail?
   Proposed answer: no. Retrieval is shown only as aggregate deltas. Reason: `scores.json` stores only retrieval aggregates, and changing the format is out of scope.
3. Should `diff` exit non-zero when regressions exist?
   Proposed answer: no. It exits 0 unless the inputs are unusable. Reason: the request only asks for a non-zero exit on a hash mismatch, and threshold gating is a separate planned capability.
4. Should LLM-judge results be diffed?
   Proposed answer: no, they are out of scope for this item. Reason: the judge is optional and non-deterministic, and the request names no judge metrics.
5. How should cases that are unscored in one or both runs be treated?
   Proposed answer: report them as "not comparable" and never count them as regressions or improvements. Reason: it follows the spirit of scenario 5 (S5), because an errored target call says nothing about quality.
6. Should `diff` run `score` itself if `scores.json` is missing?
   Proposed answer: no, it exits 1 and names the missing file. Reason: scoring can need judge credentials and network calls, and `diff` should stay a pure, offline comparison of saved files.
7. The pack says no evaluation capabilities are implemented, but the source has `run`, `validate` and `score`. Which is correct?
   Proposed answer: the source is correct, and the pack should be updated in a separate change. Reason: the pack itself says that when it and the source differ, the source wins.
