Status: approved

# Spec: Runner – call the target's /ask and store raw results

## Problem
The harness cannot yet exercise a target service. Later stages (scoring, judge, diff) need a faithful, replayable record of what the target returned for each golden case. Without it, nothing can be measured or gated in CI.

## Who it affects
- Engineers and CI jobs running `eval-harness run` against rag-bot. Intended users are not specified in the pack, so this assumes developers and CI.
- Later pipeline stages that read `results.json`.

## Outcome
One command runs every golden case against a target over HTTP and writes a self-describing `results.json`. Per-case failures are recorded as data and never abort the run.

## Current behavior (evidence)
- `src/cli.ts` is an empty stub (`export {};`). No argument parsing, HTTP client, golden loader or result writer exists. `package.json` declares the `eval-harness` bin, but only `src/cli.ts` and `src/cli.test.ts` exist.
- `.gitignore` already ignores `runs/`.
- `golden/foreman-docs/cases.jsonl` exists. Its schema is unverified here, and no loader is implemented. The pack lists golden loading and validation as planned.
- No runtime dependencies exist beyond dev tooling, and Node 24 provides global `fetch`.

## In scope
- The `eval-harness run --golden <path> --target <baseUrl> [--out <dir>] [--concurrency <n>] [--label <text>]` command.
- `POST <target>/ask` with JSON `{ "question": <string> }` for each case.
- A default concurrency of 2 and a 60 s timeout per case.
- Writing `<out>/<runId>/results.json`, with `--out` defaulting to `runs/`.
- Recording per-case failures (non-200, timeout, network error, bad JSON, contract mismatch) and continuing.
- Tests that use a local stub HTTP server.

## Out of scope
- Scoring, the judge and run diffing.
- Golden schema validation beyond what the runner needs: a case id and a question.
- Retries, authentication, multi-target support, a UI, and a database.
- Any change to golden case files.

## Results shape (proposed)
Run metadata:
- `runId`
- `timestamp` (ISO 8601 UTC)
- `targetUrl`
- `label` (null if not given)
- `golden.path`
- `golden.sha256`
- `caseCount`

Each case entry has:
- `caseId`
- `status`: one of `ok`, `http_error`, `timeout`, `network_error`, `invalid_json`, `contract_error`
- `httpStatus` (null if no response)
- `body` (parsed JSON, when parseable)
- `error` (text, when not `ok`)
- `latencyMs`

Contract shape: a JSON object with `answer` (string), `citations` (array) and `retrieved` (array). Per the pack, `retrieved[]` is the retrieval list; the element shape is not checked in this story.

## Scenarios

### S1: All cases succeed
Given a stub server answering 200 with a valid `/ask` body for every case
When I run `eval-harness run` with that golden file and the stub as target
Then `<out>/<runId>/results.json` has one entry per case
And each entry has its `caseId`, `status` `ok`, `httpStatus` 200, the parsed body and a non-negative `latencyMs`
And the metadata includes the target URL, label, golden path, golden sha256 and case count
And the exit code is 0.

### S2: One case returns 500
Given the stub returns 500 for one case and 200 for the others
When I run
Then that case is recorded with `status` `http_error`, `httpStatus` 500 and error text
And the other cases are recorded as `ok`
And the exit code is 0.

### S3: A case times out
Given the stub does not respond within the per-case timeout (60 s by default; tests use a shortened, injectable value)
When I run
Then that case is recorded with `status` `timeout`, no body and its latency
And the remaining cases complete and the exit code is 0.

### S4: Target unreachable
Given the target URL refuses connections
When I run
Then every case is recorded with `status` `network_error` and error text
And `results.json` is still written
And the exit code is 0.

### S5: Separate runs get separate directories
Given I run the command twice with the same `--out`
When I list the output directory
Then there are two distinct `<runId>` directories, each with its own `results.json` and a different `runId` in its metadata
And the second run does not overwrite the first.

### S6: Response does not match the contract
Given the stub returns 200 with valid JSON that lacks `answer`, `citations` or `retrieved`, or has the wrong types
When I run
Then that case is recorded with `status` `contract_error`
And the raw parsed body is kept
And the run completes without crashing, with exit code 0.

### S7: Body is not JSON
Given the stub returns 200 with a non-JSON body
When I run
Then that case is recorded with `status` `invalid_json` and error text
And the run continues.

### S8: Usage and file errors
Given a missing `--golden` or `--target`, an unreadable or missing golden file, an invalid `--concurrency` (non-integer or less than 1), or an unwritable `--out`
When I run
Then the command prints a message to stderr, exits non-zero, and does not write a partial `results.json`.

### S9: Concurrency is bounded
Given `--concurrency 2`, or no flag, since the default is 2
When the run executes
Then the stub never sees more than 2 in-flight requests
And the cases are listed in `results.json` in golden-file order regardless of completion order.

## Open questions and proposed answers

1. How are run IDs formed?
   Proposed answer: a UTC timestamp plus a short random suffix, for example `20261209T101500Z-a1b2c3`. The ID is sortable and collision-safe, and it keeps two runs in the same second apart (S5).
2. How is the golden file read, given that `cases.jsonl` is the only example in the repo?
   Proposed answer: treat `--golden` as a JSONL file with one case per line. Require only `id` and `question`, and use the raw file bytes for the sha256. If the golden file's schema differs, the plan adjusts the field names. Line-level problems (malformed JSON, missing id or question) are file errors under S8. Reason: the repo's only golden example is `golden/foreman-docs/cases.jsonl`, and the sha256 must cover the exact bytes.
3. Does a directory passed to `--golden` need to be supported?
   Proposed answer: no. A single file path only. Reason: the request says `<path>` and a file hash.
4. Is a non-200 2xx status (for example 201) an error?
   Proposed answer: yes, `http_error`, because the request says non-200.
5. Should the target's response body be stored if it is very large?
   Proposed answer: store it as received, with no truncation. A size cap is deferred. Reason: the results are meant to be raw.
6. How is `<target>` joined with `/ask`?
   Proposed answer: strip trailing slashes from the base URL and append `/ask`. `targetUrl` in the metadata stays as the user gave it, apart from the userinfo removal in question 8.
7. How is the timeout tested without waiting 60 s?
   Proposed answer: the timeout is an internal option with a 60 s default, and tests inject a small value. No CLI flag is added, since none was requested.
8. What happens if the target URL contains credentials?
   Proposed answer: no authentication is in scope. If the URL contains userinfo, it is not written to `results.json`; the metadata stores the URL with userinfo removed. Reason: the pack treats secrets as env-only and `runs/` could be shared.
9. Should the metadata include judge or scoring fields?
   Proposed answer: no. Scoring is out of scope.

## Risks and constraints
- Target responses are data and are stored and parsed as JSON only. Nothing in them is interpreted or executed (pack security guidance).
- `results.json` is a stored run result, which the pack flags as a data surface. It is written once per run directory and never modified later.
- Absent capabilities remain absent: no database, auth or multi-target.
- A golden file with duplicate case IDs makes results ambiguous. Proposed handling: treat it as a file error under S8.

## Measurable outcomes
- The six requested scenarios and S7–S9 are covered by tests that use only the local stub server.
- `pnpm typecheck && pnpm lint && pnpm test` pass.
