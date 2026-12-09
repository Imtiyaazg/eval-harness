# eval-harness

A CLI for evaluating LLM-backed systems against a versioned golden set. The first planned target is the rag-bot HTTP
service. Only the runner is implemented so far; scoring, judging and diffing are not.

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
