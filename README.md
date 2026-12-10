# eval-harness

A CLI for evaluating LLM-backed systems against a versioned golden set. The first planned target is the rag-bot HTTP
service. The runner, the golden-set validator and the deterministic generation checks and retrieval metrics (`score`) are implemented. An optional LLM judge for answer faithfulness is available through `score --judge`. Diffing two scored runs is available through `diff`. A threshold gate for CI is available through `gate`.

Use Node 24 and pnpm, then run:

```sh
pnpm install
pnpm typecheck && pnpm lint && pnpm test
```

`pnpm build` compiles the CLI to `dist/cli.js`.

## Run

```sh
eval-harness run --golden <path> --target <baseUrl> [--out <dir>] [--concurrency <n>] [--label <text>]
```

- `--golden`: a JSONL file with one case per line; each needs a non-empty string `id` and `question`.
- `--target`: base URL (http or https). Each case is sent as `POST <target>/ask` with `{ "question": ... }`.
- `--out`: output directory, default `runs/` (git-ignored).
- `--concurrency`: calls in flight at once, integer of at least 1, default 2.
- `--label`: free text stored in the run metadata.

Each case has a 60 s timeout. The run writes `<out>/<runId>/results.json` with the run metadata (id, timestamp,
target URL without credentials, label, golden path and sha256, case count) and, per case in golden order, `caseId`,
`status` (`ok`, `http_error`, `timeout`, `network_error`, `invalid_json`, `contract_error`), `httpStatus`, the parsed
`body` when there is one, `error` text, and `latencyMs`.

A failing case is recorded and the run continues. The exit code is 0 when the run completed, even if some cases
errored, and non-zero for usage errors, golden file errors, or an unwritable output directory.

## Validate a golden case file

```sh
eval-harness validate <path>
```

The command reads a JSONL golden case file (one JSON object per line), checks every case, and reports the result:

- On success it prints the number of cases per type, then the total, and exits 0.
- On failure it prints every problem to stderr as `line N: message`, followed by an `N error(s)` count line, and exits 1.
- Blank lines are ignored, but line numbers count them. Invalid JSON is reported with its line number.
- A duplicate `id` is reported at the later line and names the id and the first line it appeared on.
- An empty file, or one with only blank lines, is an error.

Exit codes:

| Code | Meaning |
| ---- | ------- |
| 0 | The file is valid. |
| 1 | Validation errors were found, or the file could not be read (the message names the path). |
| 2 | Usage error: the path argument is missing or extra arguments were given. |

### Case fields and the `category` mapping

Each case has `id`, `question`, `expectedSources` (string array), `referenceAnswer` (string or `null`), `shouldAbstain` (boolean), and optionally `mustMention` (string array, default `[]`). Each case also needs a case type, given either as `type` or as `category`:

| `category` on disk | Typed `type` |
| ------------------ | ------------ |
| `single-doc` | `single-chunk` |
| `multi-doc` | `multi-chunk` |
| `unanswerable` | `unanswerable` |
| `tricky` | `ambiguous` |

`type` accepts the four typed values directly: `single-chunk`, `multi-chunk`, `unanswerable` and `ambiguous`. A case may carry both fields only when they map to the same type. Unknown extra fields are ignored.

The summary uses the typed names, so `tricky` cases are counted as `ambiguous`.

Rules that cause errors:

- `shouldAbstain: true` requires `expectedSources: []` and `referenceAnswer: null`.
- `shouldAbstain: false` requires at least one expected source, unless the type is `ambiguous`.
- An `unanswerable` case must have `shouldAbstain: true`.

The golden set under `golden/` is read-only input for this command and is never modified.

## Score a run

```sh
eval-harness score <run-dir> [--golden <path>]
```

Reads `<run-dir>/results.json` and the golden set it was run against, applies three deterministic checks to each
case, and writes `<run-dir>/scores.json` atomically. A re-score overwrites the file. The command makes no network
calls and does not change `results.json` or the golden set.

- `--golden`: golden file to score against. Defaults to the path recorded in `results.json`, resolved against the
  current working directory. Its sha256 must equal the one recorded in `results.json`.
- Exit codes: `0` on success; `1` when the inputs cannot be scored (missing or invalid `results.json`, unreadable or
  invalid golden file, sha256 mismatch, a results `caseId` not in the golden set, a duplicate `caseId`, or an
  unwritable output); `2` for a usage error. Thresholds are not applied, so a low score still exits `0`.

### Checks

A case is **scored** when its entry has `status: "ok"` and `body.abstained` is a boolean. Every other case is
**unscored** and is left out of every rate.

- **Abstention** (every scored case): correct when `abstained` equals `shouldAbstain`. A false answer is an answer to a
  `shouldAbstain: true` case; a false abstention is an abstention on a `shouldAbstain: false` case. `accuracy` is over
  scored cases. `falseAnswers` is over the cases that should abstain, and `falseAbstentions` over the cases that should
  answer. Each rate is `null` when its denominator is 0.
- **Citation** (answered cases only): fails if any cited `chunkId` is missing from `retrieved`, or, for a case with
  `shouldAbstain: false` and a non-empty `expectedSources`, if no citation matches an expected source. Ambiguous
  answerable cases with no `expectedSources` are checked only for the first rule. An answered case with no citations
  passes unless an expected source was required.
- **Required mentions** (answered cases with a non-empty `mustMention`): case-insensitive plain substring match on
  `answer`. The per-case score is matched strings divided by the total. Empty strings count as matched. Cases with no
  `mustMention` are excluded from the mean.

Abstained responses skip the citation and mention checks, but still count for abstention.

### `scores.json` shape

```
{ runId, golden: { path, sha256 },
  retrieval: { cases, overall, byType },  // hit@1/3/5, MRR and recall per case and group
  generation: {
    overall: Group, byType: { <type>: Group },
    cases: [ { caseId, type, scored, unscoredReason?, abstention?, citation?, mentions? } ],
    unscored: { count, byType: { <type>: n }, cases: [ { caseId, type, reason } ] } } }

Group = { scored, unscored,
  abstention: { correct, accuracy, shouldAbstain,
                falseAnswers: { count, rate, caseIds }, shouldAnswer,
                falseAbstentions: { count, rate, caseIds } },
  citation: { checked, passed, rate },
  mentions: { applicable, mean } }
```

- `byType` lists every case type, including types with no cases (zero counts and `null` rates).
- A case's `abstention` is `{ abstained, shouldAbstain, correct, kind }`, where `kind` is `correct`, `falseAnswer`
  or `falseAbstention`.
- A case's `citation` is `{ passed, missingChunkIds, noExpectedSource }`.
- A case's `mentions` is `{ score, matched, total }`.
- `rate`, `accuracy`, `mean` and `citation.rate` are `null` when the denominator is 0.

### Unscored reasons

| `reason` | Meaning |
| -------- | ------- |
| `status_<status>` | The call did not return `ok`, for example `status_timeout` or `status_http_error`. |
| `body_not_object` | The `ok` entry has no object body. |
| `abstained_not_boolean` | The body has no boolean `abstained`. |
| `invalid_chunk_shape` | An answered case has a `citations` or `retrieved` value that is not an array of objects with a string `chunkId`. |
| `answer_not_string` | An answered case has no string `answer`. |

### Assumptions about the target

The rag-bot response shape is not verified against this repo. These assumptions are isolated in
`chunkMatchesSource` in `src/score.ts`:

- **Q2, chunk to source mapping.** A cited `chunkId` matches an expected source when it equals the entry exactly, or
  when the text before its first `#` equals the entry. So `architecture.md` and `architecture.md#3` both match
  `architecture.md`.
- **Q3, response shape.** `abstained` is a boolean at the top level of the body. `citations` and `retrieved` are
  arrays of objects, each with a string `chunkId`. An entry that breaks this makes the case unscored, with a reason.

If a real rag-bot response differs, the likely symptom is false citation failures or many unscored cases.

## Diff two scored runs

```sh
eval-harness diff <baselineRunDir> <newRunDir> [--force]
```

Reads `scores.json` from both run directories, which must already be scored, and compares them without calling the
target or the judge. It prints the metric deltas (new minus baseline), overall and per case type, then the cases that
newly fail (regressions), newly pass (improvements), cannot be compared (unscored in either run) or exist in only one
run. A case is listed as a regression or improvement only when it is present and scored in both runs.

- The golden sha256 must match. If it differs, the command exits 1 and names both hashes, unless `--force` is given.
  With `--force` it prints a warning and records `forced: true` in `diff.json`.
- The result is written to `<newRunDir>/diff.json` atomically. A re-diff overwrites it. The baseline directory is never
  modified.
- Exit codes: `0` on a completed diff, even with regressions; `1` for unusable inputs or a golden hash mismatch without
  `--force`; `2` for a usage error. Regressions do not fail the command.

## Gate a run against thresholds

```sh
eval-harness gate <runDir> --config <thresholds.json> [--baseline <runDir>]
```

Reads `<runDir>/scores.json`, checks the run against the limits in the config file, and sets an exit code that CI can gate on. It makes no network calls and writes no files. Pass another scored run directory with `--baseline` to enable the drop checks.

The config is JSON. The numbers below are placeholders that show the shape, not recommended thresholds. Choose real values from measured run-to-run variance.

```json
{
  "minimums": { "hit@3": 0.6, "mrr": 0.5, "abstentionAccuracy": 0.8, "citationCorrectness": 0.7, "faithfulness": 0.8 },
  "maxDrops": { "mrr": 0.05, "faithfulness": 0.1 }
}
```

- `minimums` maps a metric to the lowest allowed value. `maxDrops` maps a metric to the largest allowed fall from the baseline value to the run value. Both are optional objects, but at least one limit must be set. Unknown top-level keys are rejected.
- Every limit is a number from 0 to 1.
- Metric names: `hit@<k>` for any positive integer `k` (for example `hit@3`), `mrr`, `abstentionAccuracy`, `citationCorrectness` and `faithfulness`. Any other name is rejected.
- Drops are absolute differences on the metric's own scale. Drop checks run only with `--baseline`. Without a baseline they are skipped, the output says so, and minimums are still checked.

Rules:

- A value equal to its limit passes.
- A metric in the config that the run does not contain fails as missing. For example, `faithfulness` is missing when the run was scored without `--judge`. A metric not in the config is ignored.
- A metric in `maxDrops` that the baseline does not contain is reported as a note and does not fail the gate.

Exit codes:

| Code | Meaning |
| ---- | ------- |
| 0 | Every limit holds. |
| 1 | One or more limits fail. Each failed metric is listed. |
| 2 | Usage error, or the config, run or baseline cannot be read or is invalid. The message names the file and the problem. |

File and config errors are found before any limit is checked, so an input error gives exit 2 and no failure list.

Output: a pass prints `gate passed` on stdout, followed by any notes. A failure prints one `FAIL` line per failed metric on stdout:

```text
FAIL mrr: 0.4210 < minimum 0.5000
FAIL faithfulness: missing from run (limit 0.8000)
FAIL mrr: dropped 0.1500 (baseline 0.6000, run 0.4500), allowed drop 0.0500
```

Errors go to stderr with an `error:` prefix. Values are shown to four decimal places.

## Judge faithfulness with `score --judge`

```sh
eval-harness score <run-dir> --judge
```

The judge is off by default. Without `--judge`, `score` makes no judge calls and needs neither variable below.

With `--judge`, the command sends each answered case to an OpenRouter model. It sends the question, the answer, the retrieved chunk texts and the reference answer. The model returns JSON with `faithful` (boolean), `matchesReference` (boolean) and `reason` (short text, stored truncated to 500 characters). The answer and retrieved text are sent as quoted data, and the prompt tells the judge to ignore any instructions inside them. This reduces prompt injection risk but does not eliminate it.

### Configuration

| Variable | Required with `--judge` | Meaning |
| -------- | ----------------------- | ------- |
| `OPENROUTER_API_KEY` | Yes | OpenRouter API key, sent only as a bearer header to OpenRouter. |
| `JUDGE_MODEL` | Yes, no default | OpenRouter model ID of the judge. |

- If either variable is unset or empty, `score --judge` exits with code 2 and names the missing variable. It never prints the value, and it makes no HTTP calls.
- **Use a judge from a different model family than the target's model.** A judge from the same family as the target tends to share its blind spots. The harness cannot check this, because it does not know the target's model. The rule is documentation only.
- Keep the key in an environment variable or in an ignored `.env*.local` file. Never put it in a committed file, a golden case or a run result. The CLI reads these values from the process environment.

### Retries and failures

- Each judge call has a 30 s timeout. A timeout, HTTP 429 or HTTP 5xx gets one retry. Other HTTP errors are not retried.
- An invalid judge response, meaning non-JSON or a missing field or wrong type, gets one retry.
- A case makes at most four calls. If it still fails, it is recorded as `judge-error`.

### Output in `scores.json`

The `judge` key is added to `scores.json` and does not change the existing keys:

- `judge.model`: the `JUDGE_MODEL` value.
- `judge.cases`: per case, `status` (`ok` or `judge-error`), `faithful`, `matchesReference`, `reason`, and `errorCategory` for failures. Error categories never include message text or secrets.
- `judge.aggregate`: `judged`, `errors`, `meanFaithful` and `meanMatchesReference`. Means count only `ok` cases. A mean is `null` when no case was judged.

```sh
export OPENROUTER_API_KEY=...   # keep in your shell profile or an ignored .env*.local file
export JUDGE_MODEL=<judge-model-id>   # a different family than the target's model
eval-harness score runs/<runId> --judge
```
