Status: approved

# Spec: Gate: exit non-zero when thresholds fail (run 8-7)

## Problem
CI has no automated way to fail a change when evaluation quality drops. Evaluation results are planned as JSON files on disk, but nothing turns them into a pass or fail decision. Without a gate, a regression in retrieval or generation quality can merge unnoticed.

## Who it affects
- Engineers and CI pipelines that run the harness against rag-bot and need an exit code they can gate on.
- Maintainers who own the thresholds config. The pack does not name user roles, so this is an assumption.

## Outcome
A new command, `eval-harness gate <runDir> --config <thresholds.json> [--baseline <runDir>]`, reads a stored run's metrics and decides pass or fail:
- Exit 0 when the run meets every configured limit.
- Exit 1 when any limit fails. The output lists each failed metric with its value and limit.
- Exit 2 for usage or file errors.

## Evidence and current state
- The pack says the repo holds only the scaffold and no evaluation capability is implemented. I did not inspect the source beyond the pack, so treat this as unverified against code.
- Not yet implemented, and not part of this work: the run result format, metric computation (hit@k, MRR, abstention accuracy, citation correctness, faithfulness), the `--judge` option, and run diffing. This spec depends on the run directory containing computed metric values.
- The pack plans threshold-based non-zero exit for CI, so this item is consistent with the planned primary journey.

## In scope
- The `gate` subcommand and its arguments.
- A thresholds config with per-metric minimums, plus a per-metric maximum allowed drop when `--baseline` is given.
- Exit codes 0, 1 and 2, and a human-readable failure report.
- Handling of metrics that are absent from the run.
- Tests using fixture run directories and fixture configs, with no network.

## Out of scope
- Choosing threshold values. They come from measured variance in Phase 4, so the tests and docs use illustrative values only.
- Computing metrics, running the target, and running the judge.
- A dashboard, database, auth, or any other capability the pack lists as absent.
- Modifying golden cases or stored run results. The gate only reads them.

## Assumptions
- A run directory exposes its aggregate metrics in a JSON file. The exact file name and shape are set by the run-storage work and read through one module.
- Metric names in the config match the names in the run results (`hit@3`, `mrr`, `abstentionAccuracy`, `citationCorrectness`, `faithfulness`). Other `hit@k` values are possible.
- Metric values are numbers where higher is better, so a drop is baseline minus current.

## Business rules
1. A minimum fails when the run's value is below the minimum. A value equal to the minimum passes.
2. With `--baseline`, a max-drop check fails when baseline value minus run value is greater than the allowed drop. A drop equal to the allowance passes.
3. A metric listed in the config that is absent from the run fails the gate, because listing it means it is required (S5). A metric that is in the run but not in the config is ignored.
4. If the gate finds both failures and an unreadable input, the unreadable input wins and the exit code is 2.
5. All failures are collected and reported together, not just the first.
6. Run files and config content are data. They are never executed or interpreted as instructions.

## Scenarios

### S1: All metrics meet their minimums
Given a run directory whose metrics are all at or above the minimums in the config
When the user runs `eval-harness gate <runDir> --config <thresholds.json>`
Then the process exits 0
And the output states that the gate passed.

### S2: One metric is below its minimum
Given a run in which one configured metric is below its minimum
When the user runs the gate
Then the process exits 1
And the output names that metric with its value and its limit
And metrics that pass are not listed as failures.

### S3: Drop versus baseline exceeds the allowance
Given a config that sets a maximum allowed drop for a metric
And a baseline run directory passed with `--baseline`
And the run's value is lower than the baseline's by more than the allowed drop
When the user runs the gate
Then the process exits 1
And the output names the metric with the baseline value, the run value, the drop, and the allowed drop.

### S4: Invalid config file
Given a config file that is missing, is not valid JSON, has an unknown metric type, or has a non-numeric or out-of-range limit
When the user runs the gate
Then the process exits 2
And the message says which file and which problem, and does not print a stack trace.

### S5: Required metric is absent
Given a config that sets a minimum for `faithfulness`
And a run produced without `--judge`, so it has no faithfulness value
When the user runs the gate
Then the process exits 1
And the output names `faithfulness` as missing, with its limit.

### S6: Absent metric not required by the config
Given a run with no `faithfulness` value
And a config that does not mention `faithfulness`
When the user runs the gate
Then the missing metric does not affect the result, and the gate can still exit 0.

### S7: Usage and file errors
Given a missing `<runDir>` argument, a missing `--config`, a run directory that does not exist or has no readable metrics, or an unreadable baseline directory
When the user runs the gate
Then the process exits 2
And the message says what to correct.

### S8: Max-drop configured but no baseline supplied
Given a config that includes max-drop limits
And no `--baseline` argument
When the user runs the gate
Then the max-drop limits are skipped, minimums are still checked, and the output notes that drop checks were skipped.

### S9: Multiple failures
Given a run with several failing minimums, a missing required metric, and a drop violation
When the user runs the gate
Then the process exits 1
And every failure is listed with its metric, value and limit.

## Open questions

1. Should a max-drop limit with no `--baseline` be an error or skipped?
   Proposed answer: skip the drop checks and print a note (S8). Reason: one config can then serve both baseline and non-baseline CI jobs, and minimums still gate.

2. Is the drop absolute (points) or relative (percent)?
   Proposed answer: absolute difference on the metric's own scale. Reason: it is simplest to explain and matches the request's wording "maximum allowed drop per metric".

3. If a metric is listed in the config but absent from the baseline only, what happens?
   Proposed answer: the max-drop check for that metric is reported as not evaluable and does not fail, because the run itself is fine. If the run lacks the metric, S5 applies. Reason: a baseline gap is not a quality drop.

4. What is the config shape?
   Proposed answer: a JSON object with `minimums` and `maxDrops` maps from metric name to number, for example `{"minimums": {"mrr": 0}, "maxDrops": {"mrr": 0}}` (placeholder values only). Reason: it is a simple, validatable structure, and the request fixes no values.

5. Do `hit@k` names beyond `hit@3` need to be supported?
   Proposed answer: accept any `hit@<positive integer>` name, and fail it as missing if the run does not contain it. Reason: this avoids hardcoding k, and the absent-metric rule already covers it.

6. Where does the output go?
   Proposed answer: the pass or fail summary and the failure list go to stdout, and usage and file errors go to stderr. Reason: CI logs capture both, and stderr separates tool errors from quality results.

7. Does the gate need the judge or network access?
   Proposed answer: no. It only reads files. Reason: metrics are computed earlier, and the judge stays behind its provider interface.

## Risks and dependencies
- The gate cannot be completed end to end until run storage and metric computation exist. Until then, tests use fixture run directories whose shape must be agreed with that work.
- Thresholds are intentionally undecided, so a gate with a permissive config can pass regressions until Phase 4 sets real values.
- Run-to-run noise from the LLM judge can cause flaky failures on `faithfulness`. Phase 4 variance data should inform the allowed drops.

## Acceptance measures
- Each of S1–S9 is covered by an automated test that passes using only fixtures and no network.
- Exit codes 0, 1 and 2 are each demonstrated by a test.
- `pnpm typecheck && pnpm lint && pnpm test` passes.
