Status: approved

# Spec: Load and validate the golden case file

## Problem
The harness is meant to gate on a versioned golden set, but nothing reads that set yet. `src/cli.ts` is an empty scaffold (`export {};`) and `src/cli.test.ts` is a placeholder. A malformed case file would corrupt every later metric silently. Examples are a duplicate id, an unanswerable case that lists sources, or a bad JSON line.

## Who it affects
- The maintainer who writes and edits `golden/foreman-docs/cases.jsonl` by hand. They need precise, line-numbered feedback.
- CI, which needs a non-zero exit on a bad file.
- Later planned capabilities (calling the target, scoring), which need typed, trusted cases.

## Outcome
`eval-harness validate <path>` loads a JSONL case file into typed cases. It exits 0 with a per-type count summary, or it prints every problem as `line N: message` and exits non-zero. The real `golden/foreman-docs/cases.jsonl` passes, and a test proves it.

## Scope
**In**
- A typed case model and a loader or validator.
- The `validate` subcommand in `src/cli.ts`.
- Unit tests using fixtures under `test/fixtures/`.
- One test against the real golden file.

**Out**
- Calling any target.
- Scoring or metrics.
- Run storage.
- Any edit under `golden/`.
- UI, database, auth and the other capabilities the pack lists as absent.

## Current behavior (evidence)
- `src/cli.ts` contains only a shebang and `export {};`, so there is no `validate` command. `package.json` maps the bin `eval-harness` to `./dist/cli.js`.
- `src/cli.test.ts` holds only a placeholder test.
- `golden/foreman-docs/cases.jsonl` has 40 lines: 20 `single-doc`, 8 `multi-doc`, 8 `unanswerable` and 4 `tricky`.
- **The real file does not match the requested schema** (`golden/foreman-docs/README.md` documents the same shape):
  - It uses a field named `category`, not `type`.
  - Its values are `single-doc`, `multi-doc`, `unanswerable` and `tricky`, not `single-chunk`, `multi-chunk`, `unanswerable` and `ambiguous`.
  - It has no `mustMention` field.
  - Everything else matches: `id`, `question`, `expectedSources`, `referenceAnswer` and `shouldAbstain`.
- Run strictly as requested, scenario 6 would fail on every line. Scenario 6 and the instruction not to edit `golden/` conflict unless the loader accommodates the file's real shape (see Q1).
- All 8 `unanswerable` cases have `shouldAbstain: true`, `expectedSources: []` and `referenceAnswer: null`. All other cases have `shouldAbstain: false` and at least one source. This is unverified by execution, only by reading.

## Business rules
1. Each non-blank line is one JSON object. Blank or whitespace-only lines are ignored, but line numbers still count them.
2. `id` is a non-empty string and unique across the file.
3. `type` is one of `single-chunk`, `multi-chunk`, `unanswerable` or `ambiguous`.
4. `question` is a non-empty string.
5. `expectedSources` is an array of strings.
6. `referenceAnswer` is a string or `null`.
7. `mustMention` is an array of strings.
8. `shouldAbstain` is a boolean.
9. `shouldAbstain: true` requires `expectedSources: []` and `referenceAnswer: null`.
10. `shouldAbstain: false` with a type other than `ambiguous` requires at least one expected source.
11. Every error is reported, not just the first, as `line N: message`, in line order.
12. A duplicate id error names the id and both line numbers (the first occurrence and the later one).
13. Target responses and judge output are not involved here. The file is data and is never executed.

## User stories
- As a maintainer, I want every problem in the case file listed with its line number, so that I can fix them in one pass.
- As CI, I want a non-zero exit on an invalid file, so that bad goldens block the pipeline.
- As a downstream feature author, I want typed cases, so that scoring code does not re-validate raw JSON.

## Scenarios

### S1: Valid file passes with counts per type
- Given a valid cases file
- When I run `eval-harness validate <path>`
- Then it exits 0
- And it prints the number of cases per type.

### S2: Duplicate id names both lines and the id
- Given a file where two cases share an id
- When I validate
- Then it exits non-zero
- And the error names the id and both line numbers.

### S3: Unanswerable case with expected sources is rejected
- Given an unanswerable case with `shouldAbstain: true` and a non-empty `expectedSources`
- When I validate
- Then that line is reported as an error and the exit is non-zero.

### S4: Invalid JSON reports the line number
- Given a line that is not valid JSON
- When I validate
- Then the error reads `line N: ...` with the correct N, counting blank lines
- And the exit is non-zero.

### S5: Missing file gives a clear error
- Given a path that does not exist or cannot be read
- When I validate
- Then a clear error naming the path is printed and the exit is non-zero.

### S6: The real golden file passes
- Given `golden/foreman-docs/cases.jsonl`, unmodified
- When I validate it, in an automated test
- Then it passes with 40 cases and exit 0.

### S7: Blank lines are ignored
- Given a valid file with blank lines between and after cases
- When I validate
- Then it passes, and counts and any error line numbers reflect physical line positions.

### S8: Abstain and source rules
- Given a case with `shouldAbstain: true` and a non-null `referenceAnswer`
- Or given a non-ambiguous case with `shouldAbstain: false` and `expectedSources: []`
- When I validate
- Then each is rejected with a `line N:` message
- And an `ambiguous` case with `shouldAbstain: false` and no sources is accepted.

### S9: Multiple errors are all reported
- Given a file with several different problems on different lines
- When I validate
- Then every error is printed, one per line, in line order, and the exit is non-zero.

### S10: Field type errors are precise
- Given a line that is valid JSON but is not an object, or has a missing or wrongly typed field, or an unknown `type` value
- When I validate
- Then the message names the offending field.

### S11: Missing path argument
- Given no path argument
- When I run `eval-harness validate`
- Then a usage message is printed and the exit is non-zero.

## Open questions

**Q1. The real file uses `category` (`single-doc`, `multi-doc`, `unanswerable`, `tricky`) and has no `mustMention`. Scenario 6 must pass and `golden/` must not be edited. How should the loader reconcile this?**
Proposed answer: The loader accepts the on-disk field `category` and maps it to the typed `type`: `single-doc` → `single-chunk`, `multi-doc` → `multi-chunk`, `unanswerable` → `unanswerable`, `tricky` → `ambiguous`. It also accepts `type` with the four requested values directly. A case with both fields is an error if they disagree. `mustMention` is optional and defaults to `[]`. Summaries use the typed names.
Reason: this is the only way to meet S6 without touching `golden/`. It also keeps the requested model for later features. If the human prefers to rename the golden fields, that is a separate, explicitly requested change.

**Q2. Must an `unanswerable` case have `shouldAbstain: true`?**
Proposed answer: Yes. An unanswerable case with `shouldAbstain: false` is an error.
Reason: S3 only makes sense under that rule, and all 8 real unanswerable cases comply.

**Q3. Are unknown extra fields allowed?**
Proposed answer: Yes, they are ignored.
Reason: the request lists no strict-schema rule, and ignoring them leaves room for future fields without breaking old files.

**Q4. What happens with an empty file, or one containing only blank lines?**
Proposed answer: Report `file contains no cases` and exit non-zero.
Reason: a gate that passes on zero cases would be misleading.

**Q5. Exit codes and output streams?**
Proposed answer: Exit 0 on success. Exit 1 for validation errors or an unreadable file. Exit 2 for usage errors. The summary goes to stdout. Errors go to stderr, with a final line giving the error count.
Reason: it is conventional, CI-friendly, and the request only requires "non-zero".

**Q6. Where is the error reported for a duplicate id?**
Proposed answer: At the later line, with a message such as `line 7: duplicate id "sd-01" (first seen on line 2)`. Both line numbers and the id appear in the message.
Reason: S2 requires both lines and the id, and anchoring at the later line keeps the output in line order.

**Q7. Does a line with several problems produce one error or several?**
Proposed answer: One `line N: message` per distinct problem.
Reason: the request says "prints every error".

## Risks and assumptions
- The mapping in Q1 is lossy for display. `tricky` becomes `ambiguous`, although two real tricky cases are false-premise rather than ambiguous. Both rule sets still accept them, because they carry sources and `shouldAbstain: false`.
- S6 depends on the golden file staying valid. The golden README says to re-check cases when the corpus is refreshed.
- No privacy, market or accessibility concerns apply to this CLI. The tool reads a local file and makes no network calls.

## Measurable checks
- `pnpm typecheck && pnpm lint && pnpm test` passes.
- Validating the real file reports exactly 40 cases: 20 `single-chunk`, 8 `multi-chunk`, 8 `unanswerable` and 4 `ambiguous`.
