import type { GoldenCase } from './golden.js';

export type CaseStatus =
  | 'ok'
  | 'http_error'
  | 'timeout'
  | 'network_error'
  | 'invalid_json'
  | 'contract_error';

export interface CaseEntry {
  caseId: string;
  status: CaseStatus;
  httpStatus: number | null;
  /** Parsed JSON body, present only when the body parsed. */
  body?: unknown;
  /** Error text, present only when status is not `ok`. */
  error?: string;
  latencyMs: number;
}

export interface CallOptions {
  timeoutMs: number;
  fetchFn?: typeof fetch;
}

export interface RunOptions extends CallOptions {
  concurrency: number;
}

export const DEFAULT_TIMEOUT_MS = 60_000;

/** Removes userinfo from a target URL; other URLs are returned as given. */
export function sanitizeTargetUrl(target: string): string {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return target;
  }
  if (url.username === '' && url.password === '') return target;
  url.username = '';
  url.password = '';
  return url.toString();
}

/** Strips trailing slashes from the base URL and appends `/ask`. */
export function askUrl(target: string): string {
  return `${target.replace(/\/+$/, '')}/ask`;
}

function isContractShape(body: unknown): boolean {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return false;
  const b = body as Record<string, unknown>;
  return (
    typeof b.answer === 'string' && Array.isArray(b.citations) && Array.isArray(b.retrieved)
  );
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isTimeout(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err.name === 'TimeoutError' || err.name === 'AbortError')
  );
}

/**
 * POSTs the case question to `<target>/ask` and classifies the outcome.
 * Never throws. Response content is only parsed and stored, never interpreted.
 */
export async function callCase(
  target: string,
  golden: GoldenCase,
  options: CallOptions,
): Promise<CaseEntry> {
  const fetchFn = options.fetchFn ?? fetch;
  const start = performance.now();
  const done = (entry: Omit<CaseEntry, 'caseId' | 'latencyMs'>): CaseEntry => ({
    caseId: golden.id,
    ...entry,
    latencyMs: Math.round((performance.now() - start) * 1000) / 1000,
  });

  let httpStatus: number | null = null;
  try {
    const response = await fetchFn(askUrl(sanitizeTargetUrl(target)), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: golden.question }),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
    httpStatus = response.status;
    const text = await response.text();

    let parsed: unknown;
    let parsedOk = true;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsedOk = false;
    }

    if (httpStatus !== 200) {
      const error = `HTTP ${httpStatus}${response.statusText ? ` ${response.statusText}` : ''}`;
      return done(
        parsedOk
          ? { status: 'http_error', httpStatus, body: parsed, error }
          : { status: 'http_error', httpStatus, error },
      );
    }
    if (!parsedOk) {
      return done({ status: 'invalid_json', httpStatus, error: 'response body is not valid JSON' });
    }
    if (!isContractShape(parsed)) {
      return done({
        status: 'contract_error',
        httpStatus,
        body: parsed,
        error: 'response body does not match the /ask contract',
      });
    }
    return done({ status: 'ok', httpStatus, body: parsed });
  } catch (err) {
    if (isTimeout(err)) {
      return done({
        status: 'timeout',
        httpStatus,
        error: `no complete response within ${options.timeoutMs} ms`,
      });
    }
    return done({ status: 'network_error', httpStatus, error: errorText(err) });
  }
}

/**
 * Runs all cases with at most `concurrency` calls in flight. Results are in
 * golden order regardless of completion order. Never rejects.
 */
export async function runCases(
  target: string,
  cases: readonly GoldenCase[],
  options: RunOptions,
): Promise<CaseEntry[]> {
  const results: CaseEntry[] = new Array<CaseEntry>(cases.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < cases.length) {
      const index = next++;
      const item = cases[index] as GoldenCase;
      results[index] = await callCase(target, item, options);
    }
  };
  const width = Math.max(1, Math.min(Math.floor(options.concurrency), cases.length));
  await Promise.all(Array.from({ length: width }, worker));
  return results;
}
