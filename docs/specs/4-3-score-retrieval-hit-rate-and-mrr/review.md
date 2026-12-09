Status: draft

# Review: 3 - Score retrieval: hit rate and MRR

Loop 0 of 2. Each reviewer's findings, verbatim. A reply without "Verdict: pass" counts as changes needed.

## Reviewer

Verdict: pass

No P0 or P1 findings. This is a static review of the diff. I executed nothing. `status.md` records typecheck, lint and test as passing; `qa.md` says QA ran none of them.

## Findings

**P3: Recall guard uses list length, divisor uses distinct count**
Scope: code
[src/retrieval-metrics.ts](../../../src/retrieval-metrics.ts) around line 73. The guard is `input.expectedSources.length >= 2`, but the divisor is `expected.size`.
- Trigger: a golden case with `expectedSources: ["a","a"]`. It is reported as a recall case with a denominator of 1, which is arguably not multi-chunk.
- The spec says "two or more expected sources", so this is ambiguous and low impact.
- Evidence: strongly supported by code.
- Fix: guard on `expected.size >= 2`, or have the golden validator reject duplicate sources.
- Regression scenario: a duplicated single source gives `recall: null`.

**P3: `scores.json` write is not atomic**
Scope: code
[src/score-command.ts](../../../src/score-command.ts) near the `writeFile` call. `writeFileSync` truncates and then writes.
- Trigger: a crash or ENOSPC mid-write leaves a truncated `scores.json`.
- Plan.md says a single write keeps S9 true. That holds for validation failures only. A failed write can still leave a corrupt file.
- Fix: write to `scores.json.tmp`, then `renameSync`.
- Evidence: strongly supported by code.

**P3: A stale `scores.json` survives a failed run**
Scope: code
On any exit 1, an old `scores.json` from a previous run stays in place. S9 says "writes no scores.json", which is literally met. A CI consumer could still read a stale file. Either document this or delete the old file first. This is optional.

## Security

I checked the following:
- **Untrusted input.** `results.json` and golden content are only parsed and compared by string equality. They are never executed, interpolated into shell commands, or used as paths. `retrieved[].source` values are never printed.
- **Parser hardening.** `parseResults` is shape-checked and never throws. The BOM is handled. Duplicate ids are rejected.
- **Prototype pollution.** `byType` is a plain object keyed by `type`. The golden validator constrains `type` to `CASE_TYPES`, so keys like `__proto__` should not arise. I did not re-read `cases.ts` to confirm this.
- **`goldenPath` trust.** It comes from `results.json` and is read from any path. That is acceptable for a local CLI whose user already controls the files. A run directory taken from an untrusted source could make the CLI read an arbitrary local file. The only leak is golden parse error messages, which may quote line content, so the exposure is minimal.
- **Writes.** The only write is to `<runDir>/scores.json`. There are no secrets, no network calls and no new dependencies.

I found no security issues in the reviewed scope. This is not a certification that the code is secure.

## Assumptions and validation gaps
- **Unverified `results.json` schema.** It is invented, because no run command exists. If the real writer differs, only `src/results.ts` needs to change. Please confirm this when the run command lands.
- **No end-to-end test on the real fixtures.** `runScore` is never run against `test/fixtures/score/run`. The fixture tests only load the files. The in-memory and temp-dir tests cover the command, so the risk is small.
- **No CLI dispatch test.** Nothing runs `score` through `cli.ts`. Only the usage line is asserted.
- **Unscored golden cases are invisible.** An unknown id in the results fails the whole run, as planned. Golden cases that were not run are silently ignored. That matches open question 3, but the table does not show how many golden cases went unscored.

## Scope reviewed
All source, tests, fixtures and handoff docs in the diff. The metric semantics match the spec: exact match, 1-based rank, a full-list reciprocal rank, top-5 recall, error before skipped, and null means for empty groups.

No blocking findings within the reviewed scope.
