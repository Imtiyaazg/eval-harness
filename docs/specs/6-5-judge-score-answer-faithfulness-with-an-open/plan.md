Status: draft

# Plan: Judge scoring of answer faithfulness with an OpenRouter model

## Approach

I traced the existing code before planning:
- `src/score-command.ts` parses args, reads and validates `results.json`, checks the golden sha256, calls `scoreRun` and `scoreAll`, and writes `scores.json` through `writeScores`.
- `src/score.ts` already decides which cases are answered. A case is unscored unless its status is `ok` and `body.abstained` is a boolean, and abstained cases return before any answer checks.
- `src/cases.ts` gives `GoldenCase.referenceAnswer: string | null`.
- `src/runner.ts` has an injectable `fetchFn` and an `AbortSignal.timeout` pattern, which the judge reuses.
- `src/test-support/stub-server.ts` is the HTTP stub for tests.

The change is additive. When `--judge` is absent, behaviour is byte-identical to today.

**Design**
1. `JudgeProvider` is a small interface: `complete(prompt: JudgePrompt): Promise<string>`. It returns the judge's raw text and does not parse it.
2. `FakeJudgeProvider` is network-free. It takes a scripted list of raw responses or errors, consumed in order, and records every prompt it receives.
3. `OpenRouterJudgeProvider` posts to the OpenRouter chat-completions endpoint with `fetchFn` injection. Each attempt has a 30 s `AbortSignal.timeout`. Timeouts, 429 and 5xx get exactly one transport retry. Other failures are not retried.
4. A pure `judgeCase` module owns validation and the invalid-output retry. The two retry budgets are independent, so a case makes at most 4 HTTP calls.
5. `score --judge` runs the judge after `scoreRun`, for cases that are answered and have `body.answer` as a string. These are the same cases that `score.ts` scores as non-abstained.
6. Judge results are added to `scores.json` as a new top-level `judge` key. Existing keys do not change.

**Rejected alternatives**
- Parsing and retrying inside the provider: this would put JSON validation into two implementations, so the fake could not exercise S2 and S3.
- Using a JSON-mode or structured-output API parameter: not every model supports it, and validation is still needed.
- Adding a new HTTP or SDK dependency: native `fetch` suffices.
- Inferring the model family from `JUDGE_MODEL`: unreliable, so it stays documentation only (spec question 5).
- Adding `judge` fields into the existing `generation.cases`: this changes the existing `ScoresDoc` type and its tests. A separate `judge` section is safer.

**Prompt design.** The system text says the judge must ignore any instructions inside the data blocks. Question, answer, each chunk and the reference answer are each wrapped in delimited blocks. Each block is JSON-string-quoted, so the data cannot close the block, and the blocks are labelled as data.

**Stored `reason`.** It is truncated to 500 characters and stored as a plain string.

## Data and migration

There is no database. The only change is an additive key in `scores.json`, which `writeScores` already writes atomically.

```
judge: {
  model: string,
  cases: [{
    caseId,
    status: 'ok' | 'judge-error',
    faithful?, matchesReference?, reason?,
    errorCategory?
  }],
  aggregate: {
    judged, errors,
    meanFaithful: number | null,
    meanMatchesReference: number | null
  }
}
```

- `model` is the `JUDGE_MODEL` value, which is not a secret.
- `errorCategory` is one of `invalid_output`, `http_4xx`, `http_5xx`, `rate_limited`, `timeout` or `network`. It never carries message text or headers.
- Means are the fraction of true values among `ok` cases, or `null` when there are none.
- Golden cases and old `scores.json` files are untouched. There is no migration, and a re-score overwrites the file as it does today.

## Server entry points: identity, ownership, expected state

This CLI has no server entry points. The one outbound call is to OpenRouter.

- **Identity:** the `Authorization: Bearer <OPENROUTER_API_KEY>` header, read only from `process.env` (injected in tests). The key is never logged, never put in error text and never written to `scores.json`. A `redact(text, key)` helper is applied to every error string that could reach output.
- **Ownership:** not applicable. There are no users or tenants, and the output is written to the caller's run directory.
- **Expected state:** the key and `JUDGE_MODEL` must both be non-empty before any HTTP call. They are checked right after argument parsing and before any file read. A missing value gives exit code 2 and a message naming the variable only.
- **Response handling:** OpenRouter responses are untrusted data. Only `choices[0].message.content` as a string is used, and it is then validated as JSON. Anything else is invalid output.

## Risks and assumptions

**Assumptions**
- Retrieved chunk text lives at `body.retrieved[].text` (string). I could not verify this field name, and the runner stores bodies raw. Items without a string `text` are omitted from the prompt, and the case is still judged.
- The reference answer is `GoldenCase.referenceAnswer`. When it is null for an answered case, the prompt says no reference is available, and `matchesReference` is still required in the output.
- The spec's proposed answers to open questions 1-8 are adopted:
  - Wrong types count as invalid output.
  - Two independent single retries.
  - A timeout gets the transport retry. Other 4xx responses are not retried.
  - Means are `null` when empty.
  - The family rule is documentation only.
  - The `scores.json` shape is as above.
  - No size limits.
  - `reason` is truncated to 500 characters.
- Judge calls run sequentially, because the judge is opt-in and ordering is simpler to test. There is no backoff delay, and a `sleep` hook is injectable so tests don't wait.
- A missing-config failure exits with code 2.
- The OpenRouter endpoint is `https://openrouter.ai/api/v1/chat/completions`. The base URL is injectable for the stub server only. It is not a user-facing setting.
- Retry on 5xx includes 500-599.

**Risks**
- Prompt injection is mitigated, not eliminated. The tests check the prompt and not the judge's behaviour.
- Key leakage through error objects, such as the `fetch` cause chain. Mitigated by building error categories from status codes and error names only, plus redaction.
- The unverified `text` field name. Isolated in one extractor function so it can be fixed in one place.

## Work items

| Id | Work item | Files | Depends on | Complexity | Done when |
| -- | --------- | ----- | ---------- | ---------- | --------- |
| W1 | `JudgeProvider` interface, input and verdict types, prompt builder with quoted-data blocks and the ignore-instructions text, and the scripted `FakeJudgeProvider` that records prompts | `src/judge.ts`, `src/judge-prompt.ts`, `src/judge.test.ts` | - | complex | Unit tests show the prompt contains the answer and each chunk inside quoted data blocks plus the ignore-instructions line, and the fake returns scripted responses in order and exposes the prompts it received |
| W2 | Judge config loader (`JUDGE_MODEL`, `OPENROUTER_API_KEY`) and a `redact` helper. Errors name the variable only | `src/judge-config.ts`, `src/judge-config.test.ts` | - | complex | Unit tests show an unset or empty variable gives an error naming that variable and never its value, and `redact` removes the key from arbitrary text |
| W3 | `OpenRouterJudgeProvider` with 30 s timeout per attempt and one transport retry on 429, 5xx or timeout. Other failures are not retried. Errors carry a category only. `fetchFn`, base URL and `sleep` are injectable | `src/openrouter-judge.ts`, `src/openrouter-judge.test.ts` | W1, W2 | complex | Tests against `startStub` show a retry then success makes exactly 2 requests, two failures throw a categorised error, a 400 makes 1 request, an aborted slow response is handled as a failed attempt, and the key is absent from thrown errors and from the stub-visible URL or body |
| W4 | `judgeCase` and `judgeRun`. Validate the three fields and types, retry invalid output once, record `judge-error`, truncate `reason` to 500 characters, skip unanswered cases, compute the aggregate with null-safe means | `src/judge-score.ts`, `src/judge-score.test.ts` | W1 | complex | Unit tests with the fake cover valid, malformed twice (2 calls, no third), malformed then valid, wrong types, a provider error giving `judge-error`, unanswered cases skipped, and null means when no case is judged |
| W5 | Wire `--judge` into `score`. Parse the flag, check config before any file read or HTTP call, build the provider (injectable for tests), run `judgeRun`, add the `judge` key to `scores.json`, print a one-line summary, update the usage text. Pass `env` from `cli.ts`. Without the flag, nothing changes | `src/score-command.ts`, `src/cli.ts`, `src/score-command.test.ts`, `src/cli.test.ts` | W2, W3, W4 | complex | Tests show `score --judge` writes the `judge` section, missing config exits 2 naming the variable with zero HTTP calls, no-flag runs make no judge calls and need no env, no output or `scores.json` contains the key, and existing tests still pass |
| W6 | Document `score --judge`, the two env vars, and the different-model-family guidance for `JUDGE_MODEL`. Mention that the key belongs in an env var or an ignored `.env*.local` file | `README.md` | W5 | simple | The README states `JUDGE_MODEL` is required with no default and should be from a different family than the target's model, and shows the `--judge` usage |

## Test allocation

| Scenario | Layer | Work item |
| -------- | ----- | --------- |
| S1 | unit | W4 |
| S2 | unit | W4 |
| S3 | unit | W4 |
| S4 | unit | W1 |
| S5 | integration | W5 |
| S6 | integration | W5 |
| S7 | integration | W5 |
| S8 | integration | W3 |
| S9 | integration | W3 |
| S10 | unit | W4 |

Notes on the layers:
- S5 and S7 run `main`/`runScore` with an injected env and a fake provider factory, and assert zero HTTP calls.
- S6 runs W5 with a known key, a stub returning errors, and a scan of stdout, stderr, thrown messages and `scores.json`. W2 and W3 also carry their own key-absence unit assertions.
- No e2e layer exists in this repo.
