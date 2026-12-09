Status: draft

# Plan: Load and validate the golden case file

## Approach

Add a pure parser and validator, a thin command layer, and the CLI wiring. I take the proposed answers to Q1–Q7 in the approved spec as final.

- `src/cases.ts` holds the `GoldenCase` and `CaseType` types and `parseCases(text: string): { cases: GoldenCase[]; errors: CaseError[] }`.
  - It splits on `\n`, strips a trailing `\r`, and strips a leading BOM.
  - It keeps physical line numbers, skips blank lines, and runs `JSON.parse` per line.
  - It checks fields by hand, with no schema library.
  - It collects every error as `{ line, message }`, sorted by line.
  - It never throws on bad content.
- Q1 reconciliation, in the same module:
  - `type` is accepted directly.
  - `category` is mapped: `single-doc` → `single-chunk`, `multi-doc` → `multi-chunk`, `unanswerable` → `unanswerable`, `tricky` → `ambiguous`.
  - A case with both fields is an error if they disagree.
  - A case with neither is an error that names `type`.
  - `mustMention` is optional and defaults to `[]`.
  - Unknown extra fields are ignored (Q3).
- Cross-field rules, applied only when the field types are valid:
  - `shouldAbstain: true` requires `expectedSources: []` and `referenceAnswer: null`.
  - `shouldAbstain: false` with a type other than `ambiguous` requires at least one source.
  - An `unanswerable` case requires `shouldAbstain: true` (Q2).
  - A duplicate id is reported at the later line, as `duplicate id "x" (first seen on line N)` (Q6).
  - Several problems on one line give several errors (Q7).
- An empty or blank-only file gives the error `file contains no cases`. It has no line number, so it is printed without the `line N:` prefix (Q4).
- `src/validate-command.ts` exports `runValidate(args: string[], io: { out(s): void; err(s): void }, readFile = fs.readFileSync): number`.
  - It reads the file, calls `parseCases`, and prints the summary or the errors.
  - Return codes follow Q5: 0 on success, 1 for validation errors or an unreadable file, 2 for a missing path argument (with a usage message).
  - The summary goes to stdout, with the count per typed name and the total.
  - Errors go to stderr, one `line N: message` per line, then a final `N error(s)` line.
  - The unreadable-file message names the path and the error code or message.
- `src/cli.ts` keeps the shebang. It dispatches `validate` to `runValidate` and sets `process.exitCode`. An unknown or missing subcommand prints usage and exits 2.

Rejected alternatives:
- **Add zod or another schema library.** It is a new dependency, and per-line precise messages and the `category` mapping are easy to write by hand.
- **Put all the logic in `cli.ts`.** It could not be unit-tested without spawning a process.
- **Edit `golden/` to rename `category` to `type`.** The brief forbids it.
- **Reject the real file's shape.** S6 would fail.
- **Stop at the first error.** The spec requires every error to be reported.
- **Spawn the built CLI in tests.** `dist` is not guaranteed to exist, and `runValidate` with injected IO covers the same behaviour.

## Data and migration

- There is no schema, database, or migration. The input is a read-only JSONL file.
- Fixtures are new files under `test/fixtures/`. Nothing under `golden/` is modified.
- The typed model is in-memory only.

## Server entry points: identity, ownership, expected state

- There are no server entry points. The CLI reads one local file path given by the user and makes no network calls.
- The file content is treated as data. It is parsed with `JSON.parse` only and never executed or interpolated into commands.
- The path is used only for reading the file. Error messages echo the path and the parser's own messages. They do not echo whole lines of file content.

## Risks and assumptions

- **Risk: the real file differs from the spec.** The spec's evidence about the real file was checked by reading, not by running. If W5 fails on the real file, the implementer must report which lines fail and must not edit `golden/`.
- **Risk: the lossy mapping.** `tricky` shows as `ambiguous` in the summary. Both rule sets still accept the tricky cases.
- **Assumption: test layout.** Unit tests sit next to the source as `src/*.test.ts`, as the existing `src/cli.test.ts` does. Fixtures live under `test/fixtures/` and are resolved relative to the test file. The implementer checks the `vitest.config.ts` and `tsconfig.json` include and exclude patterns, and adjusts them minimally only if needed.
- **Assumption: the real-file path.** The real-file test resolves `golden/foreman-docs/cases.jsonl` relative to the test file, not to the current working directory.
- **Assumption: ids.** Ids are compared case-sensitively and exactly.
- **Assumption: non-empty strings.** `id` and `question` must be non-empty after trimming.
- **Assumption: array entries.** Entries in `expectedSources` and `mustMention` must be strings. Empty strings are allowed.
- **Assumption: `referenceAnswer`.** It must be a string or null. An empty string is allowed.
- **Assumption: `shouldAbstain`.** A missing value is an error. There is no default.
- **Dependencies.** None are added.

## Work items

| Id | Work item | Files | Depends on | Complexity | Done when |
| -- | --------- | ----- | ---------- | ---------- | --------- |
| W1 | Case types and `parseCases`: line splitting, JSON parsing, field checks, `category` mapping, cross-field rules, duplicate ids, empty-file error | `src/cases.ts` | W3 | complex | `parseCases` returns typed cases and sorted `{line, message}` errors for every rule in the spec. The W3 tests pass and `pnpm typecheck` is clean. |
| W2 | `runValidate` command and CLI wiring: usage, summary to stdout, errors to stderr with a count line, unreadable-file error, exit codes 0/1/2 | `src/validate-command.ts`, `src/cli.ts` | W1 | complex | `runValidate` returns 0, 1 or 2 per Q5. `cli.ts` dispatches `validate`, keeps the shebang, and prints usage for an unknown command. `pnpm typecheck && pnpm lint` pass. |
| W3 | Parser unit tests with small fixtures, written first and seen to fail | `src/cases.test.ts`, `test/fixtures/valid.jsonl`, `test/fixtures/blank-lines.jsonl`, `test/fixtures/duplicate-id.jsonl`, `test/fixtures/unanswerable-with-sources.jsonl`, `test/fixtures/invalid-json.jsonl`, `test/fixtures/abstain-rules.jsonl`, `test/fixtures/multiple-errors.jsonl`, `test/fixtures/field-types.jsonl`, `test/fixtures/empty.jsonl` | - | simple | The tests cover S1–S4 and S7–S10 at the parser level. They fail before W1 and pass after it. |
| W4 | Command and CLI tests: summary output, error output, exit codes, missing file, missing argument, with injected IO | `src/validate-command.test.ts`, `src/cli.test.ts` (replace the placeholder) | W2, W3 | simple | The tests cover S1, S2, S4, S5 and S11 at command level. The placeholder test is removed or replaced. All pass. |
| W5 | Real golden file test: validate `golden/foreman-docs/cases.jsonl` unmodified | `src/golden.test.ts` | W2 | simple | The test asserts exit 0, 40 cases, and the counts 20 `single-chunk`, 8 `multi-chunk`, 8 `unanswerable`, 4 `ambiguous`. Nothing under `golden/` has changed. |
| W6 | Final green run, and a README note on `validate` usage and the `category` mapping | `README.md` | W4, W5 | simple | `pnpm typecheck && pnpm lint && pnpm test` pass. The README documents `eval-harness validate <path>`, the exit codes, and the `category` mapping. |

## Test allocation

| Scenario | Layer | Work item |
| -------- | ----- | --------- |
| S1       | unit  | W3 |
| S2       | unit  | W3 |
| S3       | unit  | W3 |
| S4       | unit  | W3 |
| S5       | unit  | W4 |
| S6       | integration (real file, no network) | W5 |
| S7       | unit  | W3 |
| S8       | unit  | W3 |
| S9       | unit  | W3 |
| S10      | unit  | W3 |
| S11      | unit  | W4 |

Layer notes:
- S1, S2 and S4 are also checked at command level in W4, for the output format and exit code.
- W1 makes the parser-level scenarios pass.
- W2 makes S5 and S11 pass.
- W1 and W2 together make S6 pass.
