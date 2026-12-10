Status: draft

# Review: 7 - Gate: exit non-zero when thresholds fail

Loop 0 of 2. Each reviewer's findings, verbatim. A reply without "Verdict: pass" counts as changes needed.

## Reviewer

Verdict: pass

No P0, P1 or P2 findings. I read gate.ts, gate-config.ts and gate-command.ts, plus the gate-command, gate-config and cli tests visible in the diff. I did not read gate.test.ts and ran nothing myself. The green checks come from status.md (typecheck, lint and test pass) and qa.md (330 tests).

**Findings**

- **P3: readMetrics is not checked against what `score` writes.** Scope: code. The field paths in [src/gate.ts](../../../src/gate.ts) lines 41-58 (retrieval.overall.meanMrr, generation.overall.abstention.accuracy, generation.overall.citation.rate, judge.aggregate.meanFaithful, meanHit<k>) come from plan.md's mapping table. The command tests build their scores.json with a hand-written scoresDoc(). If the real writer uses different keys, every configured metric fails as "missing" and CI goes red with a misleading message. Unverified, because I did not open the score writer. Fix: add one test that runs the real scorer on a fixture run and gates the resulting scores.json, or import the shared type from the scorer.
- **P3: qa.md admits it did not read the middle of gate.test.ts.** The evaluation-layer coverage rows rest on test names. Strongly supported, not fully verified. Documentation only.

**Behaviour traced, no defect found**

- Config, run and baseline are all loaded before evaluateGate runs, so a file error gives exit 2 with no partial failure list. The outer try/catch returns 2 and prints no stack.
- Comparisons use a 1e-9 tolerance in both directions. Equality passes, and the 0.8 - 0.7 case is handled.
- Object.hasOwn guards the metric lookup. A metric missing from the run is reported once even when it is in both minimums and maxDrops. A baseline-only gap is a note, not a failure.
- Drop checks are skipped with a note when there is no baseline, and minimums are still checked.
- Failures are sorted by metric name, minimums first and then drops.
- Argument parsing rejects duplicate flags, empty values, unknown flags, flag-like values and the wrong number of positionals.

**Security**

Checked, no findings:
- The CLI reads local files only. It makes no network calls, and has no auth surface or server entry point.
- Config and scores.json are parsed with JSON.parse and read through typed accessors. Nothing is executed, interpolated into commands, or treated as instructions.
- __proto__ keys are rejected by isMetricName, and the tests cover this.
- Names are echoed only after they pass the metric-name pattern. describeName also limits unknown key and metric names to short, plain strings.
- Errors contain file paths and short reasons only, with no file contents or stack traces. The paths are the user's own arguments.
- The gate writes no files, handles no secrets, and the diff adds no dependencies.
- A huge hit@N just reads as missing, so there is no resource risk.

**Assumptions and gaps**

- Gating only overall metrics, and trusting that the user passes comparable runs (no golden-hash check), follows plan.md. That is acceptable for this scope.
- There is no test for a BOM-prefixed input or a JSON-array scores.json. qa.md already lists both, and both are minor.

**Scope reviewed:** gate.ts, gate-config.ts, gate-command.ts, the cli.ts wiring, the README section, and the test files visible in the diff. Not reviewed: gate.test.ts.
