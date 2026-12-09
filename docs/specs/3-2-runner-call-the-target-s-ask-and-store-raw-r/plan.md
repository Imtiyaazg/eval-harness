Status: draft

# Plan: Runner – call the target's /ask and store raw results

## Approach

The runner is a small set of focused modules under `src/`. It uses Node 24's global `fetch`, `node:fs/promises`, `node:crypto` and `node:util` `parseArgs`. No new dependencies are added.

- `src/args.ts` parses and validates the CLI flags and returns a typed options object, or a usage error.
- `src/golden.ts` reads the golden file as bytes and computes the sha256 over those bytes. It parses the bytes as JSONL, requires a non-empty string `id` and `question` on each non-blank line, and rejects duplicate ids and empty files. Other fields are ignored. The format was confirmed against `golden/foreman-docs/cases.jsonl`, which has `id` and `question` plus extra fields.
- `src/runner.ts` has a pure `callCase(target, case, {timeoutMs, fetchFn?})` that never throws and returns a case entry. It also has `runCases(cases, {concurrency, ...})`, a bounded worker pool that writes each result into its golden-order slot.
- `src/results.ts` has `makeRunId()`, `sanitizeTargetUrl()` and `writeResults(outDir, runId, doc)`.
- `src/cli.ts` exports `main(argv, {stdout, stderr, timeoutMs?})` and returns an exit code. A guarded entry point calls it and sets `process.exitCode`. A `#!/usr/bin/env node` shebang is added so the `bin` entry works after `pnpm build`.

Case classification in `callCase`:

- A timeout uses `AbortSignal.timeout(timeoutMs)`. It covers both the headers and the body read, and an abort or timeout error gives `timeout`.
- Any other `fetch` rejection gives `network_error`.
- A status other than 200 gives `http_error`, with `httpStatus` and short error text. The body is kept only if it parses as JSON.
- A 200 whose body fails `JSON.parse` gives `invalid_json`.
- A 200 whose parsed body is not an object with `answer` a string and `citations` and `retrieved` arrays gives `contract_error`, and the parsed body is kept.
- Otherwise the status is `ok`.
- Latency is measured with `performance.now()` around the whole call.

Target responses are only ever `JSON.parse`d and stored. Nothing in them is interpreted.

Run output:

- The run id is `YYYYMMDDTHHMMSSZ-<6 hex chars>` from `crypto.randomBytes(3)`.
- The out dir is created with `mkdir -p`, and then the run dir is created with a non-recursive `mkdir`, so an existing directory fails instead of being overwritten. This happens before any HTTP call, so an unwritable `--out` fails fast with a non-zero exit.
- `results.json` is written to `results.json.tmp` and renamed, so a partial file is never left behind.
- Cases appear in golden order.

Rejected alternatives:

- Third-party CLI parser, HTTP client (undici/axios), or p-limit. The need is small, and each would be an unjustified dependency.
- Running the CLI as a child process in tests. It is slower and harder to inject the timeout. `main()` is called in-process against a real local `node:http` stub server, so the HTTP path is still exercised.
- A `--timeout` CLI flag. It was not requested, so the timeout is an internal option (spec Q7).
- `Promise.all` over all cases. It breaks the concurrency bound.
- Directory-of-files golden input or a JSON array. The spec chose a single JSONL file.

## Data and migration

- New file output only: `<out>/<runId>/results.json`, written once and never modified. There is no database and no migration.
- Shape:
  - `runId`
  - `timestamp` (ISO 8601 UTC)
  - `targetUrl` (userinfo removed)
  - `label` (string or null)
  - `golden: {path, sha256}`
  - `caseCount`
  - `cases[]`, each with `caseId`, `status`, `httpStatus` (number or null), `body` (present only when parsed), `error` (present only when not `ok`) and `latencyMs`
- The golden path is stored as given on the command line.
- Golden files are only read, never written.

## Server entry points: identity, ownership, expected state

This is a CLI and has no server entry points of its own. The only outbound call is `POST <target>/ask`.

- Identity: no authentication is in scope. Credentials in the target URL are stripped before the request and before storage.
- Ownership: not applicable. Output goes only under the user-supplied `--out`, in a freshly created run directory.
- Expected state, for outbound calls:
  - Only `http:` and `https:` targets are accepted.
  - Only a 200 with a contract-valid JSON body is `ok`.
  - Every other outcome is recorded as data.
  - Response bodies are never executed or treated as instructions.
  - No secrets are read or logged.

## Risks and assumptions

- Assumption: golden format is JSONL. Blank lines are skipped, and a UTF-8 BOM is tolerated when parsing but still hashed. Malformed lines, a missing `id` or `question`, duplicate ids and an empty file are all S8 file errors, and the message includes the line number.
- Assumption: the run id format and the `/ask` join follow spec Q1 and Q6.
- Assumption: a 2xx status other than 200 is `http_error` (Q4). Bodies are stored without a size cap (Q5).
- Assumption: `targetUrl` is stored verbatim unless it has userinfo. In that case it is rewritten through `URL` with the credentials cleared.
- Assumption: an invalid `--target` (unparseable or not http/https) is a usage error under S8.
- Assumption: `--concurrency` must match `/^\d+$/` and be at least 1. There is no upper cap.
- Assumption: an unknown flag or an extra positional argument is a usage error. A missing or unknown subcommand prints usage to stderr and exits non-zero.
- Risk: the default 60 s timeout makes real timeouts slow, so tests inject a short value through `main`'s options.
- Risk: the stub server must be closed in `afterEach`. The hanging-case stub must be released on close so Vitest does not hang. `closeAllConnections()` is used.
- Risk: `eslint .` also lints test files, and `rootDir: src` means all code and tests live under `src/`.
- Risk: stored results contain whatever the target returned. They are data only, and `runs/` is already git-ignored.

## Work items

| Id | Work item | Files | Depends on | Complexity | Done when |
| -- | --------- | ----- | ---------- | ---------- | --------- |
| W1 | Argument parsing and validation: `parseRunArgs(argv)` returns options or a usage error. It covers the required `--golden` and `--target`, the http/https target check, `--out` defaulting to `runs/`, integer `--concurrency` of at least 1 defaulting to 2, `--label`, and unknown flags. | `src/args.ts`, `src/args.test.ts` | - | simple | Unit tests cover the valid and each invalid input from S8 and the defaults. `pnpm typecheck && pnpm lint && pnpm test` pass. |
| W2 | Golden loader: read the file once as bytes, compute the sha256 over those bytes, and parse the JSONL into `{id, question}[]`. Reject missing and unreadable files, malformed lines, a missing `id` or `question`, duplicate ids and an empty file, with line-numbered errors. | `src/golden.ts`, `src/golden.test.ts` (temp-dir fixtures, no edits to `golden/`) | - | complex | Unit tests pass for a valid file, the extra-fields case, a known sha256 and each rejection. The test runs against a copy of one real line shape. Nothing under `golden/` is modified. |
| W3 | Case caller and pool: `callCase` classifies results as `ok`, `http_error`, `timeout`, `network_error`, `invalid_json` or `contract_error` and never throws. `runCases` is a bounded pool that returns results in golden order. The module also provides `sanitizeTargetUrl` and the `/ask` URL join. | `src/runner.ts`, `src/runner.test.ts`, shared test helper `src/test-support/stub-server.ts` | W2 | complex | Tests against the local stub cover each status, the timeout with a short injected value, an unreachable port, the peak in-flight count of at most 2, and golden-order output. Timeouts and errors never reject. |
| W4 | Results writer: `makeRunId`, and `writeResults`, which creates the out dir, creates the run dir non-recursively, then writes through a temp file and rename. | `src/results.ts`, `src/results.test.ts` | - | complex | Tests show the run id format and that two ids differ. They show that an existing run dir is not overwritten, that an unwritable out dir throws, and that no `results.json` is left on failure. |
| W5 | CLI wiring: `main(argv, io)` in `src/cli.ts` parses the arguments, loads the golden file, creates the run dir, runs the cases, writes `results.json`, and returns exit 0 or non-zero. It prints errors to stderr, adds the shebang, and has a guarded entry point. It also documents the command in `README.md`. | `src/cli.ts`, `src/cli.test.ts`, `README.md` | W1, W2, W3, W4 | complex | The end-to-end tests below pass, and `pnpm build` emits `dist/cli.js` with the shebang. `pnpm typecheck && pnpm lint && pnpm test` pass. |

## Test allocation

| Scenario | Layer | Work item |
| -------- | ----- | --------- |
| S1 | integration (in-process `main` against a stub HTTP server) | W5 |
| S2 | integration (stub) | W5 |
| S3 | integration (stub, injected short timeout) | W5 |
| S4 | integration (closed port) | W5 |
| S5 | integration (stub, two runs with the same out dir) | W5 |
| S6 | integration (stub) | W5 |
| S7 | integration (stub) | W5 |
| S8 | unit (flags in W1, file errors in W2, unwritable out dir in W4) plus integration (exit code, stderr and no `results.json` in W5) | W5 |
| S9 | integration (stub measures peak in-flight and the golden-order output) | W5 |

Scenario-level behaviours are also covered at unit level in W3 (classification) and W4 (run id and directory), which prepare W5 to pass.
