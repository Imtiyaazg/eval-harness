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
