Status: draft

# QA: Load and validate the golden case file

Skill note: the `playwright-best-practices` skill was not used. This is a CLI with no browser layer, and the plan allocates only unit and integration tests. I changed only test files. No production code was touched.

| Scenario | Layer | Test | Status | Notes |
| -------- | ----- | ---- | ------ | ----- |
| S1 | unit | [src/cases.test.ts](../../../src/cases.test.ts) "S1: a valid file yields…" | covered | Asserts no errors, 4 cases, and one case of each type. |
| S1 | unit (command) | [src/validate-command.test.ts](../../../src/validate-command.test.ts) "S1: a valid file returns 0…" | covered | Asserts exit 0, exact stdout lines with the per-type counts and total, and empty stderr. |
| S1 | unit (CLI wiring) | [src/cli.test.ts](../../../src/cli.test.ts) "S1: validate on a valid file exits 0…" | covered | Exercises `cli.ts` through `process.argv` with captured stdio. |
| S2 | unit | [src/cases.test.ts](../../../src/cases.test.ts) "S2: a duplicate id is reported…" | covered | Error at line 3. Message names `"d-01"` and "first seen on line 1". |
| S2 | unit (command) | [src/validate-command.test.ts](../../../src/validate-command.test.ts) "S2: a duplicate id returns 1…" | covered | Asserts exact stderr and exit 1. |
| S3 | unit | [src/cases.test.ts](../../../src/cases.test.ts) "S3: an unanswerable case with expected sources is rejected" | covered | Error only at line 2, message names `expectedSources`. The valid line 1 produces no error. |
| S4 | unit | [src/cases.test.ts](../../../src/cases.test.ts) "S4: invalid JSON is reported…" | covered | Fixture has a blank line, so the error is at physical line 3. |
| S4 | unit (command) | [src/validate-command.test.ts](../../../src/validate-command.test.ts) "S4: invalid JSON returns 1…" | covered | Asserts the `line 3: invalid JSON:` prefix, the count line, and exit 1. |
| S5 | unit | [src/validate-command.test.ts](../../../src/validate-command.test.ts) "S5: a missing file…" and "S5: an unreadable file with an injected reader…" | covered | The real ENOENT and an injected EACCES both name the path and give exit 1. |
| S5 | unit (CLI wiring) | [src/cli.test.ts](../../../src/cli.test.ts) "S5: validate on a missing file…" | covered | Asserts exit 1 and that the path appears in the message. |
| S6 | integration (real file, no network) | [src/golden.test.ts](../../../src/golden.test.ts) | covered | Validates the unmodified `golden/foreman-docs/cases.jsonl`. Asserts exit 0, empty stderr, and exact stdout (20/8/8/4, total 40). The path is resolved relative to the test file. |
| S6 support (Q1 mapping) | unit | [src/cases-category.test.ts](../../../src/cases-category.test.ts) | added | The `category` to `type` mapping for all four values, defaulting `mustMention` to `[]`, agreeing and disagreeing `type`/`category`, and neither field present. Also covers an unanswerable case with `shouldAbstain: false` (Q2), CRLF and BOM tolerance, and ignored extra fields (Q3). The plan lists none of these as scenario rows, but S6 depends on them. |
| S7 | unit | [src/cases.test.ts](../../../src/cases.test.ts) "S7: blank and whitespace-only lines are ignored…" | covered | Asserts no errors and the expected ids in order. The line-number half of S7 is covered by S4's blank-line fixture. |
| S8 | unit | [src/cases.test.ts](../../../src/cases.test.ts) "S8: abstain and source rules…" | covered | Errors at lines 1 and 2 only. The ambiguous case at line 3 is accepted. |
| S9 | unit | [src/cases.test.ts](../../../src/cases.test.ts) "S9: every error is reported…" | covered | Asserts error lines `[2,3,4,5]` in order. |
| S10 | unit | [src/cases.test.ts](../../../src/cases.test.ts) "S10: non-object lines and bad field types…" | covered | Eight lines. Each message names the offending field. Line 1 (non-object) is checked only for being reported. |
| S11 | unit | [src/validate-command.test.ts](../../../src/validate-command.test.ts) "S11: …" (3 tests) | covered | Missing, empty, and extra arguments all return 2 and print the usage message. |
| S11 | unit (CLI wiring) | [src/cli.test.ts](../../../src/cli.test.ts) "S11: validate with no path…", unknown command, no command | covered | Asserts exit 2 and the usage text on stderr. |

Weak tests: none found that needed changing. The tests assert observable outcomes (exit codes, exact output, error lines), and the only mocks are injected IO and an injected reader. The parser tests read fixtures from disk.

Remaining gaps:
- The S10 test does not check the message text for the non-object line. It checks only that line 1 is reported.
- Whole-file behaviour such as the built `dist/cli.js` bin is not tested. The plan rejected spawning the built CLI.
- No test checks that `golden/` is unchanged. That is a review check on the diff, and the diff shows no changes under `golden/`.

Commands run:
- `pnpm test`: exit 0. 5 files and 37 tests passed, including the 10 new ones in `src/cases-category.test.ts`.
- `pnpm typecheck`: exit 0.
- `pnpm lint`: exit 0.

No product defects found.
