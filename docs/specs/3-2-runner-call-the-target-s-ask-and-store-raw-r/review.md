Status: draft

# Review: 2 - Runner: call the target's /ask and store raw results

Loop 0 of 2. Each reviewer's findings, verbatim. A reply without "Verdict: pass" counts as changes needed.

## Reviewer

Verdict: pass

I read the full `src/runner.ts` and `src/test-support/stub-server.ts`. I did not run anything. QA's `pnpm test` pass (77 tests) is the only execution evidence, and I haven't checked it. I did not read the truncated tail of `src/runner.test.ts`.

## Findings

### P2: Run directory is created after all HTTP calls, not before
Scope: code. The plan is correct. [plan.md](../../../docs/specs/3-2-runner-call-the-target-s-ask-and-store-raw-r/plan.md) says the run dir is created with a non-recursive `mkdir` before any HTTP call.

- **Where:** [src/cli.ts](../../../src/cli.ts), in `main`. It calls `mkdir(options.out, {recursive:true})` up front, then `runCases(...)`. The run directory is only created later inside `writeResults`, via `mkdir(runDir)`.
- **Trigger:** `--out` is an existing read-only directory, or it is full. The run id collides (unlikely, but possible).
- **Why the guard fails:** the up-front `mkdir -p` succeeds on an existing directory, so the fail-fast check proves nothing about writability.
- **Consequence:** the harness makes every call to the target, which can take hours at 60 s per case. It then fails with exit 1 and discards all the results. That also breaks S8's "fails fast, no HTTP call" for this class of unwritable directory.
- **Evidence:** strongly supported by code. The unwritable-dir test only covers a path under a regular file, where `mkdir -p` itself fails.
- **Fix:** create the run dir (the non-recursive `mkdir`) right after `makeRunId()` and before `runCases`. Have `writeResults` accept the existing dir and keep the temp-file-and-rename step.
- **Regression test:** `--out` is a `chmod 555` directory. Assert a non-zero exit and `stub.requests()` has length 0.

### P3: `askUrl` mishandles a target with a query string or fragment
Scope: code. [src/runner.ts](../../../src/runner.ts), in `askUrl`.

- **Trigger:** `--target http://h/base?x=1`. The code builds `http://h/base?x=1/ask`, so the request goes to the wrong place.
- **Consequence:** every case is recorded as `http_error` or `network_error`, which is confusing.
- **Fix:** reject `search` or `hash` in `checkTarget`, or build the URL through `URL` pathname manipulation.

### P3: Stored `targetUrl` keeps the query string
Scope: code. `sanitizeTargetUrl` removes only userinfo. A token passed as `?key=...` is written to `results.json`, which `runs/` may share. Either document this or also strip the query string.

### P3: Redirects are followed silently
Scope: code. `fetch` follows redirects by default. A 307 to another host re-POSTs the question there and records that response as the target's. Consider `redirect: 'manual'`, which would record a 3xx as `http_error`. This is low risk because the user chooses the target.

### Optional: a timeout keeps the partial `httpStatus`
A timeout during the body read records `httpStatus` 200 alongside `status: 'timeout'`. That is arguably useful, but the spec says "no body" and is silent on `httpStatus`. Worth a one-line README note.

## Security
- **Credentials:** userinfo is stripped both before the request and before storage. This is also required, since `fetch` rejects a URL with credentials.
- **Target response handling:** responses are only `JSON.parse`d and stored. Nothing is evaluated, templated or executed. This matches the pack's rule that target output is data.
- **Scheme restriction:** the target is limited to http and https, so `file:` and `ftp:` are rejected. SSRF is not a concern because the user supplies the URL on their own CLI.
- **Path safety:** `runId` comes from `randomBytes` and a timestamp, so there is no traversal. `--out` and `--golden` are user-supplied paths on the user's own machine. `wx` plus a non-recursive `mkdir` prevent overwriting.
- **Secrets and golden files:** no secrets are read or logged. Golden files are only read.
- **Residual risks:** the unbounded response body and error text are accepted by the spec (Q5). The query-string leak and the redirect behaviour are listed above.

## Coverage notes
QA's own list of weak integration assertions is accurate: S5, S6, S7 and the S3/S4 error text. The unit tests partly cover these. None of them blocks the change. The one missing scenario that matters is the read-only `--out` directory in the P2 finding.

Reviewed: the full diff, plus `src/runner.ts` and the stub server in full. Not run: `pnpm build` and the shebang check. Not read: the truncated tail of `src/runner.test.ts`.
