Status: draft

# Review: 6 - Diff two scored runs: regressions and improvements

Loop 0 of 2. Each reviewer's findings, verbatim. A reply without "Verdict: pass" counts as changes needed.

## Reviewer

Verdict: pass

No P0 or P1 findings are open. I read all of `src/diff.ts`, `src/diff-command.ts`, the `writeDiff` test names in `src/results.test.ts`, and the `citation` and `mentions` handling in `src/score.ts`. I ran nothing myself. `status.md` and `qa.md` report typecheck, lint and 268 tests green.

## Findings

**P3: a type key named `__proto__` is silently dropped from the per-type output**
- Scope: code
- Evidence: [src/diff.ts](../../../src/diff.ts) lines 133-137 (`parseScores`): `byType[t] = ...` on a plain `{}`. `diffScores` uses the same pattern.
- A `scores.json` with `"__proto__"` as a type key would lose that group without any error. Types come from `CASE_TYPES`, so this is mostly theoretical, but the files can be hand-edited.
- Fix: build `byType` with `Object.create(null)` or a `Map`, or reject unexpected type keys.
- Regression scenario: parse a `scores.json` with a `"__proto__"` type key and assert it is kept or rejected.

**P3: `diff.json` records the directory arguments as typed**
- Scope: code
- Evidence: [src/diff-command.ts](../../../src/diff-command.ts) lines 126-130 pass `dir: baselineDir` and `dir: newDir` through unchanged.
- A relative path such as `../x` is only meaningful from the original working directory.
- Fix: record `path.resolve(dir)`, or document that paths are stored as typed.

**P3: the error fallback interpolates `e.message`**
- Scope: code
- Evidence: the `reason` helper in [src/diff-command.ts](../../../src/diff-command.ts) lines 38-41.
- Only fs errors reach it, and they carry a `.code`. It is harmless in practice but does not match the plan's "paths and error codes, not content".

## Checked and found sound

- **Pass rule.** `score.ts` always sets `citation` on a scored case (line 140) and sets `mentions` only when applicable (line 144). `isPassing` matches that storage format.
  - A present `citation` with `passed: false` is a failure, as it should be.
  - A malformed sub-result is conservatively treated as a failure, per the plan.
- **Classification.** Only-in-one-run is checked first, then unscored on either side (not comparable), then pass or fail. Unscored cases never become regressions.
- **Case ids.** `Map` lookup is safe against prototype keys, and duplicate ids are rejected at parse time.
- **Deltas.** `-0` is normalised, a null on either side gives null, and the type keys are the sorted union of both runs.
- **Hash guard.** It runs before any write, and `forced` is true only when the hashes differ and `--force` was given.
- **Write path.** It uses a temp file and a rename, and the failure path is tested. The baseline directory is never written, and a test snapshots it.
- **Argument parsing and exit codes.** Usage errors are rejected before any file access. Exit codes match the spec.

## Security

- **Threat model.** This is a local CLI with no server entry points, no auth and no network. The attacker-controlled inputs are the `scores.json` content and the directory arguments.
- **Content as data.** `scores.json` is parsed with `JSON.parse` and never evaluated. Its strings (case ids, types, reasons, hashes) are only printed and written to `diff.json` as JSON values.
- **Terminal output.** A crafted case id could carry ANSI or control characters to the terminal. The risk is low, because the user supplied both run directories and the files come from `score`.
- **Resource use.** Parsing is O(n) with no recursion. A very large `scores.json` is read fully into memory, which is acceptable for local run output.
- **Secrets, dependencies and external calls.** No secrets are read or logged, no new dependencies were added, and no external calls are made.
- **Paths.** The write target is fixed at `<newRunDir>/diff.json`. The user picks the directory, so there is no traversal beyond what they asked for.
- **Not certified secure.** Nothing here makes that claim.

## Gaps and notes

- `qa.md` lists two minor gaps, and I agree with them:
  - no assertion that the `-` null marker is printed;
  - no command-level check that improvements are printed.
- `qa.md` says the `writeDiff` tests could not be verified from the truncated diff. The search shows tests for write, overwrite, and rejection on a circular document, so W1 is covered.
- The pack still says nothing is implemented. The plan already notes this and it is out of scope here.
- Unreviewed: the rest of `src/results.ts` beyond the `writeDiff` signature, and the test bodies after the truncation point in `src/diff.test.ts`.
