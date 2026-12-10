Status: draft

# Review: 5 - Judge: score answer faithfulness with an OpenRouter model

Loop 0 of 2. Each reviewer's findings, verbatim. A reply without "Verdict: pass" counts as changes needed.

## Reviewer

Verdict: pass

No P0 or P1 findings. The diff was truncated partway through `src/openrouter-judge.test.ts`, so I did not see the rest of that test file or the diff past it. I read `src/openrouter-judge.ts` and `src/score-command.ts` in full. I ran no commands; the gates (typecheck, lint, test) are recorded as green in `status.md`.

## Findings

**P2: Missing chunk text is judged silently against an empty context**
Scope: code
- [src/judge-score.ts](../../../src/judge-score.ts) `retrievedTexts` and `judgeRun` (around lines 85-120).
- The `retrieved[].text` field name is unverified, and the README says rag-bot items have `chunkId`.
- If the field is absent or named differently, `chunks` is `[]` and the judge still returns a verdict. It will mostly return `faithful: false`.
- Those verdicts are recorded as `ok` and counted in `meanFaithful`. The mean then looks like a real faithfulness regression when it is really a field-name mismatch.
- Evidence: strongly supported by code. The test covers only the omit-one-chunk path.
- Fix: when an answered case yields zero chunk texts, record it as `judge-error` with a new category such as `no_context`, or at least print a warning. This keeps it out of the means.
- Regression scenario: an answered case with `retrieved: [{chunkId:'a#1'}]` gives `judge-error`, and the fake receives zero prompts.

**P3: Retry on 429 has no backoff and ignores `Retry-After`**
Scope: code
- [src/openrouter-judge.ts](../../../src/openrouter-judge.ts) `complete`, which calls `sleep(0)`.
- An immediate retry after a 429 will usually hit the same limit. A rate-limited run then fills with `rate_limited` errors.
- The plan accepted this. If the failure turns out to be common, honour `Retry-After` with a cap.

**P3: A run where every judge call fails still exits 0**
Scope: code
- [src/score-command.ts](../../../src/score-command.ts) judge block.
- With a bad key, every case becomes `http_4xx` (judge-error), the means are `null`, and the exit code is 0. The one-line summary shows the error count.
- This is acceptable while gating is out of scope. The thresholds item must treat `null` means as a failure, not a pass.
- The same behaviour means a 401 is retried per case rather than failing fast. This is only a cost issue, because the judge is opt-in.

**P3: `matchesReference` is still required when no reference answer exists**
Scope: code
- [src/judge-prompt.ts](../../../src/judge-prompt.ts) `buildJudgePrompt`.
- When `referenceAnswer` is null, the judge is told no reference exists but must still return `matchesReference`. The value is arbitrary and is averaged into `meanMatchesReference`.
- Consider storing `matchesReference` only when a reference exists, or excluding those cases from that mean.

## Security
What I checked:
- **Key handling:**
  - The key is read only from `env`, which `cli.ts` defaults to `process.env`. It is sent only in the `authorization` header.
  - `JudgeTransportError` carries a category only, with no `cause` and no network text.
  - `runScore` redacts the key from caught errors.
  - Judge content is redacted before the 500-character truncation. Tests assert the key is absent from errors and the request body.
- **Config failure:** `loadJudgeConfig` runs before any file read or HTTP call. It exits 2 and names only the variable.
- **Judge and OpenRouter output as data:**
  - Only `choices[0].message.content` as a string is used.
  - It is parsed as JSON and checked for the three fields with the right types.
  - `reason` is truncated and stored as a plain string.
  - Nothing from the judge output is executed or used as a path or URL.
  - Prompt injection is mitigated by JSON-quoted blocks plus the ignore line, as the README states. It is not eliminated.
- **SSRF and redirects:** the base URL is hardcoded. It is overridable only through constructor options in tests, not through env or CLI. There is no user-controlled URL.
- **Dependencies:** none added. Native `fetch` is used.
- **Timeouts:** `AbortSignal.timeout` covers both the request and the body read.
- **Unreviewed:** the rest of `src/openrouter-judge.test.ts` and anything after it in the truncated diff.

## Assumptions and gaps
- The 30 s default timeout value is not asserted in any test. This is minor and already noted in `qa.md`.
- The no-flag path leaves `scores.json` structurally unchanged, based on the code (`judge` is added only when `judgeConfig` is set). I did not diff the output bytes.

Verdict: pass. Fix the P2 before relying on `meanFaithful` against real rag-bot output.
