Status: draft

# Plan: Gate: exit non-zero when thresholds fail (run 8-7)

## Approach

The repo is no longer scaffold-only. `score` already writes `<runDir>/scores.json`, and `diff` and `score` already show the CLI pattern. This plan follows that pattern: a `gate-command.ts` that exposes `runGate(args, io)`, dispatched from `cli.ts`, with injected `out` and `err` writers and no throwing.

The gate reads only `scores.json` and never writes anything. It never reads `results.json` or the golden file. It never calls the judge or the network.

Design:
1. **`gate-config.ts`** parses and validates the thresholds config, which has the shape `{ "minimums": {metric: number}, "maxDrops": {metric: number} }`. It returns `{ok, config}` or `{ok:false, error}`. This is open question 4's proposed shape.
2. **`gate.ts`** is a pure module with no IO. It has two parts:
   - `readMetrics(doc)` extracts a `Record<metricName, number | null>` from a raw `scores.json` value. It never throws.
   - `evaluateGate(config, run, baseline?)` returns `{failures, notes}`.
3. **`gate-command.ts`** handles IO, argument parsing, exit codes and formatting. `cli.ts` wires in the `gate` case and the top-level usage line.

### Metric mapping (read from `scores.json`, overall group)

| Config name | Source in `scores.json` |
| --- | --- |
| `hit@k` for any positive integer k | `retrieval.overall.meanHitK`. Today the file has only k = 1, 3, 5. Any other k is missing from the run and fails as absent (open question 5). |
| `mrr` | `retrieval.overall.meanMrr` |
| `abstentionAccuracy` | `generation.overall.abstention.accuracy` |
| `citationCorrectness` | `generation.overall.citation.rate` |
| `faithfulness` | `judge.aggregate.meanFaithful` |

A value that is absent, `null`, or not a finite number counts as missing. This covers `faithfulness` when the run was scored without `--judge`.

`diff.ts` has a similar reader for `scores.json`, but it does not read `judge`. I rejected extending it because `diff` is a separate, already shipped command. `gate.ts` has its own small reader.

### Decisions on the spec's open questions

These follow the spec's proposed answers:
- Drop checks are skipped when there is no `--baseline`, and the output notes it (S8).
- The drop is absolute: baseline minus run.
- A metric missing only from the baseline is reported as "not evaluable" and does not fail.
- Failures and the pass line go to stdout. Exit 2 errors go to stderr with an `error:` prefix.

### Rejected alternatives

- **CLI flags per metric** (`--min mrr=0.5`). This is harder to validate and version, and the request specifies a config file.
- **Reusing exit code 1 for file errors, as `score` and `diff` do.** The spec requires 2 for usage and file errors so CI can tell a tool error from a quality failure. The gate deliberately differs, and the code comments will say why.
- **A validation library such as zod.** The repo hand-validates everywhere, so a new dependency is not justified. This plan adds none.
- **Recomputing metrics from `results.json`.** This duplicates `score` and is out of scope.

## Data and migration

- No new stored data and no migration. The gate only reads `scores.json` and the config file, and it never modifies golden cases or run results.
- The config is a new JSON file owned by the user: `{"minimums": {...}, "maxDrops": {...}}`.
- Config validation (every failure exits 2 and names the file and the problem):
  - The file is missing or unreadable, is not valid JSON, or its top level is not an object.
  - There is an unknown top-level key. Typos should not silently disable a check.
  - `minimums` or `maxDrops` is not an object.
  - A metric name does not match `hit@<positive integer>`, `mrr`, `abstentionAccuracy`, `citationCorrectness` or `faithfulness`.
  - A limit is not a finite number in [0, 1].
  - Both maps are empty or absent, because a gate that checks nothing is a mistake.
- No threshold values are chosen. Tests and README use illustrative values labelled as such.

## Server entry points: identity, ownership, expected state

There are no server entry points. This is a local CLI that reads files and makes no HTTP calls. There is no auth or ownership model in the pack.

The controls that apply instead:
- **Input handling.** Config and `scores.json` content is parsed as data only and never executed or used as instructions. Only known fields are read, and values are checked with `typeof` and `Number.isFinite`.
- **Error messages.** They include file paths and a short reason, with no stack traces. They never echo whole file contents.
- **Metric names.** User-supplied names are printed only after they pass the name pattern, so no unvalidated text is echoed.
- **Expected state.** The run directory must contain a readable `scores.json` with a JSON object. Anything else exits 2.

## Risks and assumptions

- **Floating point.** `0.8 - 0.7` is `0.10000000000000009`, which would wrongly fail an allowed drop of 0.1. Comparisons use a tolerance of 1e-9. Equal values pass, as business rules 1 and 2 require. A unit test covers this.
- **Faithfulness flakiness.** The judge is noisy. That is a threshold-setting concern for Phase 4, not a code concern.
- **Metrics in `scores.json`.**
  - Assumption: the shape is what `score` writes today (see mapping above). If run storage changes, only `readMetrics` changes.
  - Assumption: only overall metrics are gated. The config has no per-type thresholds.
  - Assumption: `recall` is not named in the request, so a config naming it exits 2 as an unknown metric. `hit@k` is accepted for any positive k.
- **Metric listed only under `maxDrops`.**
  - Assumption: listing it means it is required (business rule 3). If the run lacks it and `--baseline` is given, it fails as missing.
  - Without `--baseline` all drop checks are skipped (S8), including this missing check.
- **Missing in both minimums and maxDrops.** A metric missing from the run is reported once as missing, not twice.
- **Baseline problems.** An unreadable or invalid baseline `scores.json` exits 2 (S7). The gate does not compare golden hashes, because `diff` owns that check. Assumption: the user passes comparable runs.
- **Precedence.** Exit 2 beats exit 1 (business rule 4). All inputs are read and validated before any evaluation, so a file error never produces a partial failure report.
- **CLI parsing.** Parse arguments by hand, as `score` and `diff` do. Reject duplicate flags, empty values, unknown flags, and a number of positionals other than one.
- **Output.** Metrics print with 4 decimals. A failure line looks like `FAIL mrr: 0.4210 < minimum 0.5000`. The format is documented in the README.

## Work items

| Id | Work item | Files | Depends on | Complexity | Done when |
| -- | --------- | ----- | ---------- | ---------- | --------- |
| W1 | New thresholds-config module: `parseGateConfig(text)` with the validation listed under Data and migration. Pure and never throws. Returns `{ok, config: {minimums, maxDrops}}` or `{ok:false, error}`. Exports the metric-name check. | `src/gate-config.ts` | - | complex | `src/gate-config.test.ts` passes. It covers a valid config, bad JSON, a non-object top level, an unknown top-level key, an unknown metric, `hit@0`, `hit@x`, `hit@3`, `hit@12`, a non-number limit, NaN, a limit of -0.1 or 1.1, and an empty config. Each error message names the problem. |
| W2 | New pure evaluation module. `readMetrics(doc)` implements the mapping table. `evaluateGate(config, runMetrics, baselineMetrics \| undefined)` returns `failures` (kinds: `below-minimum`, `missing`, `drop-exceeded`, each with metric, value and limit; the drop kind also carries baseline value and drop) and `notes` (drop checks skipped, baseline gap not evaluable). Uses a 1e-9 tolerance. Collects every failure, in a stable order. | `src/gate.ts` | W1 | complex | `src/gate.test.ts` passes. It covers equal-to-minimum passing, below-minimum failing, a drop equal to the allowance passing, a drop above it failing, the `0.8 - 0.7` vs 0.1 float case, a missing run metric, a baseline-only gap producing a note and no failure, a metric not in the config being ignored, drop checks skipped without a baseline, a metric missing once in both maps reported once, and a mix of several failures. |
| W3 | New command. `runGate(args, io)` parses `<runDir> --config <file> [--baseline <dir>]`. It reads and validates the config, `<runDir>/scores.json` and the optional baseline `scores.json`, then calls `evaluateGate`. Output rules: exit 0 prints `gate passed` plus any notes; exit 1 prints one line per failure to stdout; exit 2 prints `error: ...` to stderr, plus a usage line for argument errors. Never throws and never writes files. | `src/gate-command.ts` | W1, W2 | complex | `src/gate-command.test.ts` passes. It uses temp directories with fixture `scores.json` files and fixture configs, and no network. It asserts exit codes 0, 1 and 2, the stdout and stderr content, that no file is written, and that no stack trace appears in the output. |
| W4 | Wire the `gate` case into `main` in `cli.ts` with the same io adapters as `diff`. Add the `gate` line to `TOP_USAGE`. Add a README section covering usage, config shape with illustrative values, the metric names, exit codes and output format. | `src/cli.ts`, `README.md` | W3 | simple | `src/cli.test.ts` shows the `gate` subcommand reaching `runGate` and the usage text listing `gate`. `pnpm typecheck && pnpm lint && pnpm test` is green. |

## Test allocation

| Scenario | Layer | Work item |
| -------- | ----- | --------- |
| S1 | integration (command with fixture dirs, no network) | W3 |
| S2 | unit (evaluation); integration (stdout names metric, value, limit) | W2, W3 |
| S3 | unit (evaluation); integration (stdout shows baseline, run, drop, allowed) | W2, W3 |
| S4 | unit (config validation); integration (exit 2, stderr names file and problem, no stack trace) | W1, W3 |
| S5 | unit (evaluation); integration (stdout names `faithfulness` as missing with its limit) | W2, W3 |
| S6 | unit (evaluation); integration (exit 0 with `faithfulness` absent and not configured) | W2, W3 |
| S7 | integration (missing arguments, missing `--config`, absent or unreadable run or baseline directory, exit 2) | W3 |
| S8 | unit (evaluation); integration (drop checks skipped note, minimums still checked) | W2, W3 |
| S9 | unit (evaluation collects every failure); integration (all failures listed, exit 1) | W2, W3 |

An end-to-end `eval-harness gate` run through `main` in `cli.test.ts` covers the wiring, using the same fixtures, and belongs to W4.
