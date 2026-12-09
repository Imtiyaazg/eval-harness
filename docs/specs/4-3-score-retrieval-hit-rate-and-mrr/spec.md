Status: approved

# Spec: Score retrieval, hit rate and MRR (run 4-3-score-retrieval-hit-rate-and-mrr)

## Problem
Teams evaluating rag-bot cannot tell whether the right sources were retrieved, separately from whether the answer text was good. Without a retrieval-only score, a bad answer can't be traced to retrieval or generation.

## Who it is affected
Engineers and CI owners who run eval-harness against rag-bot. The pack does not specify user roles, so this spec assumes one role: a CLI user.

## Outcome
`eval-harness score <runDir>` reads a saved run and reports retrieval quality (hit@1/3/5, MRR, recall for multi-chunk cases), overall and per case `type`. It writes `<runDir>/scores.json` and prints a table.

## Evidence and current state
- The pack says the repo holds only the scaffold and that no evaluation capability is implemented. My attempt to inspect source in this session failed, so the claims below are unverified against code.
- Not implemented and assumed to come from earlier work items: the golden-case loader, the run command and the `results.json` format. This spec depends on them.
- Assumed inputs, to be confirmed against the actual schema when the plan is written:
  - `results.json` records the golden file path, and per case: id, `type`, outcome (ok or error), and `retrieved[]` in rank order, each item with a `source`.
  - Golden cases carry `expectedSources` (possibly empty or absent for unanswerable cases).
- The pack lists a UI, dashboard and database as absent. None is needed here: output is a console table and a JSON file.

## Scope
In:
- The `score` subcommand taking a run directory.
- hit@k for k = 1, 3, 5. A hit means any expected source appears in the top k retrieved.
- Reciprocal rank of the first expected source.
- Recall in the top 5 for multi-chunk cases (more than one expected source).
- Aggregates overall and per case `type`.
- A count of errored cases, shown and excluded from means.
- `scores.json` written into the run directory, and a printed table.

Out:
- Answer quality, citations, abstention accuracy, faithfulness and the judge.
- Diffing runs and threshold gating or exit codes for thresholds (separate planned capabilities).
- Modifying golden cases or `results.json`.

## Business rules
- Matching is by exact string equality between a retrieved item's `source` and an entry in `expectedSources`.
- Rank is 1-based position in `retrieved`.
- Reciprocal rank is 1/rank of the first retrieved item that matches any expected source, or 0 if none is retrieved. It considers the full retrieved list, not only the top 5.
- Recall = distinct expected sources found in the top 5 divided by the number of expected sources.
- A case is multi-chunk when it has two or more expected sources.
- Cases with no `expectedSources` (unanswerable) are excluded from retrieval metrics and counted separately as skipped.
- Errored cases are counted in an error count, excluded from every mean, and never scored as zeros.
- Means are taken over scored cases only. A group with no scored cases reports null, not 0.
- Retrieved data from the target is treated as data only.

## Scenarios

### S1: Expected source ranked first
Given a successful case whose expected source is rank 1 in `retrieved`
When the run is scored
Then hit@1, hit@3 and hit@5 are 1 and reciprocal rank is 1

### S2: Expected source ranked third
Given a successful case whose expected source is rank 3
When the run is scored
Then hit@1 is 0, hit@3 is 1, hit@5 is 1 and reciprocal rank is 1/3

### S3: Expected source missing
Given a successful case whose expected source is not in `retrieved`
When the run is scored
Then hit@1, hit@3 and hit@5 are 0 and reciprocal rank is 0

### S4: Multi-chunk recall
Given a case with 2 expected sources and only 1 of them in the top 5 retrieved
When the run is scored
Then recall is 0.5
And recall is reported only for multi-chunk cases

### S5: Unanswerable cases excluded
Given cases with no `expectedSources`
When the run is scored
Then they contribute to no retrieval metric or mean
And they are shown as a skipped count

### S6: Errored cases reported, not zeroed
Given cases whose target call errored
When the run is scored
Then they are counted as errors and the number is shown in the table and `scores.json`
And means are computed without them

### S7: Aggregates overall and per type
Given scored cases of several `type` values
When the run is scored
Then `scores.json` and the table give mean hit@1/3/5, MRR and mean recall (multi-chunk only) overall and for each `type`, with the scored count and error count for each group

### S8: Output written and printed
Given a valid run directory
When `eval-harness score <runDir>` runs
Then `<runDir>/scores.json` is written with per-case and aggregate scores
And a table is printed
And `results.json` and the golden file are unchanged

### S9: Invalid input
Given the run directory or `results.json` is missing or malformed, or the recorded golden file path cannot be read
When `score` runs
Then it exits non-zero with a clear message naming the problem
And it writes no `scores.json`

## Open questions
1. Hit rate for k greater than the number of retrieved items: treat the missing ranks as not found?
   Proposed answer: yes. Reason: a short list simply has fewer chances to hit, and the request defines hit by presence in the top k.
2. Should matching normalise source strings (case, paths, URLs)?
   Proposed answer: no, exact match. Reason: the request says `source` is compared to `expectedSources`, and normalisation rules are unspecified.
3. If the run contains a case that is missing from the golden file (or the reverse)?
   Proposed answer: fail with the invalid-input error (S9) for a case in results but absent from the golden file; ignore golden cases that were not run. Reason: scoring needs `expectedSources`, and a run may cover a subset.
4. Does the score command fail on low scores?
   Proposed answer: no, it exits 0 when it scores successfully. Reason: thresholds and CI gating are a separate planned capability.
5. Is a re-run allowed to overwrite `scores.json`?
   Proposed answer: yes. Reason: scoring is deterministic and derived from the saved run.
6. Is the same expected source appearing twice in `retrieved` a concern for recall?
   Proposed answer: count distinct expected sources only. Reason: keeps recall within 0 to 1.

## Risks and assumptions
- The `results.json` and golden schema are unverified; the plan must confirm field names (`retrieved[].source`, `type`, error marker).
- A very small number of cases per `type` makes the means noisy, so the scored count is shown beside each mean.
- Golden files are human-written data and are only read.
