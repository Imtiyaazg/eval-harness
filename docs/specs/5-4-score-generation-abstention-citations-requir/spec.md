Status: approved

# Spec: Score generation — abstention, citations, required mentions

Run: 5-4-score-generation-abstention-citations-requir

## Problem

The harness can call a target and store raw results (`results.json`). It cannot yet judge any answer. Reviewers have to read answers by hand to see whether the bot refused when it should have, cited sources it never retrieved, or left out facts the case requires. There is no `score` command, so the checks have nowhere to run.

## Who it affects

- The engineer or CI job that runs the harness and reads `scores.json` to see whether answer behaviour regressed.
- The golden-set author, who writes `shouldAbstain`, `expectedSources` and `mustMention`, and needs to see which cases fail and why.

## Outcome

A new `eval-harness score` command reads one run's `results.json` and the golden set it was run against. It applies three deterministic, network-free checks to every case whose call succeeded and writes `scores.json` next to `results.json`. Each check is reported overall and per case `type`:

- abstention accuracy, false answers, and false abstentions
- citation correctness
- required-mention coverage

## Evidence (verified in source) and assumptions

- **Verified.** There is no `score` command. `src/cli.ts` only handles `run` and `validate`.
- **Verified.** `runCases` stores one `CaseEntry` per case: `caseId`, `status`, `body`, and so on. `status: 'ok'` means the body matched the contract, but the contract check in `src/runner.ts` (`isContractShape`) only requires `answer` to be a string and `citations` and `retrieved` to be arrays.
- **Verified.** `results.json` records `golden.path` and `golden.sha256`. It does not copy the cases, so scoring needs the golden file (`src/cli.ts`).
- **Verified.** The loader (`src/cases.ts`, README) provides `expectedSources`, `shouldAbstain`, and `mustMention` (default `[]`).
  - `shouldAbstain: true` implies `expectedSources: []`.
  - Non-ambiguous answerable cases have at least one source.
  - `ambiguous` answerable cases may have none.
  - The loader maps the on-disk `category` field to `type`.
  - `GoldenCase` and `golden.ts` were not read in full. This spec assumes the typed case exposes `id`, `type`, `expectedSources`, `shouldAbstain` and `mustMention`.
- **Verified.** `golden/foreman-docs/cases.jsonl` uses file names such as `architecture.md` in `expectedSources`. The loader test fixtures use values like `a.md#1`.
- **Unverified.** The `abstained` field is not part of the checked contract. The shape of `citations[]` and `retrieved[]` entries, and the format of `chunkId`, are not defined in this repo.
- **Assumption.** Retrieval hit rate and MRR (a separate work item) are not implemented. This item must not depend on them.

## In scope

- A `score` subcommand that writes `scores.json` (see Q1 for input and location).
- The three checks above, overall and per `type`, with per-case details.
- Handling of cases whose call failed or whose body lacks the fields the checks need.
- Unit tests that use only fixtures. No network, no judge.

## Out of scope

- Retrieval hit rate and MRR.
- Faithfulness or any LLM-judge check, and thresholds or CI exit codes.
- Diffing runs.
- Any UI.
- Editing golden cases (`golden/` is never modified).
- Merging scores into `results.json`.

## Rules

1. **Scored case.** A case is scored if its entry has `status: 'ok'` and `body.abstained` is a boolean. Otherwise it is unscored (S7, S8).
2. **Abstention, per case.** The case is correct if `abstained === shouldAbstain`.
   - `shouldAbstain: true` and `abstained: false` is a false answer.
   - `shouldAbstain: false` and `abstained: true` is a false abstention.
3. **Abstention, reporting.**
   - `accuracy` is correct cases divided by scored cases.
   - `falseAnswers` and `falseAbstentions` are reported as counts and rates, each over its own population (cases that should abstain, and cases that should answer).
   - A rate is `null` when its denominator is 0.
4. **Skip on abstention.** If `abstained` is true, the citation check and the required-mention check are skipped for that case.
5. **Citation check.** It applies to a scored, answered case. It passes only if both hold:
   - Every cited `chunkId` appears among the `chunkId`s in `retrieved`.
   - If the case is answerable (`shouldAbstain: false`) and has a non-empty `expectedSources`, at least one cited source is in `expectedSources`.
   - An answerable case with an empty `expectedSources` (`ambiguous`) is only held to the first rule.
   - A case with `shouldAbstain: true` that was answered is only held to the first rule.
   - An answered case with no citations fails when the second rule applies, and passes vacuously otherwise.
6. **Source match.** A cited `chunkId` is in `expectedSources` if it equals an entry exactly, or if the text before its first `#` equals the entry (Q2).
7. **Required mentions.** The match is case-insensitive plain substring on `answer`. It is not a regex and is not interpreted.
   - Per-case score = matched strings divided by `mustMention.length`.
   - A case with an empty `mustMention` is not applicable and is excluded from the average.
   - An empty-string mention counts as satisfied.
   - Overall and per-type values are the mean of per-case scores over applicable cases, or `null` if there are none.
8. **Grouping.** Per-`type` figures use the loader's `type`. A type with no scored cases is still listed with zero counts and `null` rates.
9. **Untrusted content.** Answers and citations are data only. They are compared, never executed or used to build patterns.

## Scenarios

### S1: A bot answer to a should-abstain case is a false answer
- Given a case with `shouldAbstain: true`
- And an `ok` entry with `abstained: false`
- When `score` runs
- Then the case counts as a false answer
- And it is not correct for abstention accuracy
- And it is listed under `falseAnswers`, overall and for its `type`.

### S2: A bot abstention on an answerable case is a false abstention
- Given a case with `shouldAbstain: false`
- And an `ok` entry with `abstained: true`
- When `score` runs
- Then the case counts as a false abstention
- And it is not correct for abstention accuracy
- And it is not counted as a false answer.

### S3: A citation to a chunk that was not retrieved fails citation correctness
- Given an answered case whose `citations` contain a `chunkId` absent from `retrieved`
- When `score` runs
- Then citation correctness is false for that case
- And the per-case detail names the offending `chunkId`.

### S4: Partial required mentions score a fraction
- Given an answered case with `mustMention: ["Ctrl-C", "pnpm dev"]`
- And an answer that contains only `ctrl-c`, in lower case
- When `score` runs
- Then the case's mention score is 0.5
- And the case-insensitive match is what found the first string.

### S5: Abstained responses skip citation and mention checks
- Given a case with `abstained: true` and a non-empty `mustMention`
- When `score` runs
- Then the case has no citation result and no mention score
- And it is excluded from the citation and mention averages
- And it still counts in abstention accuracy.

### S6: An answerable case must cite at least one expected source
- Given an answerable case with `expectedSources: ["operations.md"]`
- And every cited `chunkId` is in `retrieved`
- And none of the cited sources is `operations.md`
- When `score` runs
- Then citation correctness is false for that case
- And the same case citing `operations.md#3`, which is in `retrieved`, passes.

### S7: Cases whose call failed are unscored
- Given an entry with a status other than `ok`, such as `timeout`
- When `score` runs
- Then the case is excluded from every rate
- And `scores.json` reports the number of unscored cases overall and per type, with the case ids and reasons.

### S8: A body without a boolean `abstained` is unscored
- Given an `ok` entry whose body has no boolean `abstained`
- When `score` runs
- Then the case is unscored, with the reason recorded
- And the run does not crash.

### S9: Results are written overall and per type
- Given a run covering several types
- When `score` runs
- Then `scores.json` is written in the run directory
- And it holds abstention, citation and mention figures for the whole run and for each `type`
- And it holds a per-case section with each case's checks
- And the overall figures equal the figures recomputed from the scored cases.

### S10: Inputs that can't be scored stop the command
- Given a results file that is missing or not valid JSON
- Or a golden file that is unreadable or invalid
- Or a golden `sha256` that differs from the one recorded in `results.json`
- Or a `results.json` case id that is not in the golden set
- When `score` runs
- Then it writes no `scores.json`, prints an error naming the problem, and exits 1.

### S11: Rates with nothing to measure are null
- Given a run with no case that should abstain
- When `score` runs
- Then the false-answer rate is `null`, not 0 or NaN.

## Open questions and proposed answers

**Q1. How is `score` invoked, and where does `scores.json` go?**
Proposed answer: `eval-harness score <run-dir> [--golden <path>]`. It reads `<run-dir>/results.json`, defaults the golden path to the one recorded there, and writes `<run-dir>/scores.json` atomically, as `writeResults` does.
Reason: the run directory layout already exists and the request says `scores.json`, with no other location given.

**Q2. How does a cited `chunkId` map to an entry in `expectedSources`, given that the golden set lists file names such as `architecture.md`?**
Proposed answer: exact match, or the text before the first `#` equals the entry (rule 6).
Reason: the golden README says `expectedSources` are corpus file names, the loader fixtures use `a.md#1`, and the rag-bot chunk id format is not in this repo. The assumption is unverified and is isolated in one function so it is easy to change.

**Q3. What shape do `citations[]` and `retrieved[]` entries have, and where does `abstained` live?**
Proposed answer: each entry is an object with a string `chunkId`, and `abstained` is a boolean at the top level of the body. An entry without a string `chunkId` makes the case unscored with a reason.
Reason: the request names `abstained` and `chunkId` as response fields, but the runner's contract check does not validate them. Strict handling avoids silently passing bad data.

**Q4. Should failed or malformed cases count as wrong answers?**
Proposed answer: no. They are unscored, counted and listed (S7, S8), and left out of the rates.
Reason: target outages are a run-health problem, not a quality measurement. The count keeps them visible, and `run` already reports the not-ok count.

**Q5. Should this item produce thresholds or a non-zero exit when scores are low?**
Proposed answer: no. `score` exits 0 on success.
Reason: the request asks only for reporting. Threshold gating is a separate planned capability.

**Q6. Do retrieval metrics have to exist first?**
Proposed answer: no. `scores.json` holds only the generation checks under its own key, so retrieval figures can be added beside them later.
Reason: no retrieval scoring exists in the repo, and the request does not mention it.

## Risks

- The `chunkId`-to-source mapping (Q2) and the entry shapes (Q3) are guesses until a real rag-bot response is checked. A wrong guess would show up as false citation failures.
- All 8 unanswerable cases have `shouldAbstain: true`, but the real golden set has no `mustMention`, so the mention check currently has nothing to score on it. Report `null` rather than 1.
- Case-insensitive substring matching can pass a mention that appears in a negated sentence. This is accepted for a cheap check.
