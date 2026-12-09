Status: draft

# Review: Load and validate the golden case file

Loop 0 of 2. Each reviewer's findings, verbatim. A reply without "Verdict: pass" counts as changes needed.

## Reviewer

Verdict: pass

No P0 or P1 findings. This was a static review of the diff. I ran nothing myself. I rely on qa.md and the status.md gate results for the green `pnpm typecheck`, `pnpm lint` and `pnpm test`, and for the real-file count of 40.

## Findings

**P3: Invalid-JSON messages echo file content**
- Scope: code
- Evidence: src/cases.ts, in the `JSON.parse` catch (`fail(`invalid JSON: ${e.message}`)`). plan.md says errors "do not echo whole lines of file content".
- On Node 24, `JSON.parse` errors often quote a snippet of the offending line.
- Impact is low: the file is local and maintainer-authored, and the output goes only to the user's own terminal or CI log. It is still a gap against the plan, and golden content could land in public CI logs.
- Fix: report a fixed `invalid JSON` message plus the position, or update the plan to accept the snippet.
- Regression scenario: for the invalid-JSON fixture, assert the message does not contain `Broken line?`.
- Confidence: strongly supported by code, not reproduced.

**P3: `golden/` is not guarded by a test**
- Scope: code
- qa.md admits no test checks that `golden/` is unchanged. The diff shows nothing under `golden/`, so the "do not edit" constraint holds today. S6 proves the file validates, not that it is untouched. This is optional.

## Security
- **Input handling:** file content goes only through `JSON.parse`. It is never executed or interpolated into commands, and no `eval` or dynamic import is involved.
- **Prototype pollution:** `has(CATEGORY_TO_TYPE, obj.category)` uses `hasOwnProperty`, so a `category` of `__proto__` or `constructor` is rejected. Parsed objects are not merged or spread.
- **Network and secrets:** there are no network calls, no secrets and no new dependencies.
- **Path handling:** the user-supplied path is only read. It is echoed in error messages, which is acceptable for a local CLI.
- **Target and judge output:** none is involved in this change.
- **Not reviewed:** denial of service from very large files. The whole file is read into memory, which is proportionate for a golden set.

## Correctness checks
- **Per-line errors:** every error is collected with its physical line number, blank lines count toward numbering, and the errors are sorted by line (stable sort).
- **Duplicate ids:** the id is registered even when the line has other errors, so duplicates are still reported. The message names the id and the first line.
- **Cross-field rules:** they apply only when the fields they read are valid, so the output has no cascading noise.
- **Rules from the spec:** the Q1 `type`/`category` reconciliation, the Q2 rule that an unanswerable case must abstain, and the abstain and source rules all match the spec.
- **Empty file:** it gives the no-line-number error and exit 1.
- **Exit codes:** 0, 1 and 2 follow Q5.
- **Tests:** coverage matches the plan's allocation. The tests assert exact output and exit codes, and the only mocks are the injected IO and reader.

## Optional, not blocking
- The `USAGE` string is defined in cli.ts and again in validate-command.ts. That is minor duplication.
- The S10 test does not assert the message for the non-object line, as qa.md notes.

**Scope reviewed:** all files in the diff. `golden/` was not opened.
