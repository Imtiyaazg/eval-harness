import path from 'node:path';

export type CaseStatus = 'ok' | 'error';

export interface RetrievedItem {
  source: string;
}

export interface ResultCase {
  id: string;
  status: CaseStatus;
  /** Rank order. Always empty for errored cases. */
  retrieved: RetrievedItem[];
}

export interface RunResults {
  goldenPath: string;
  cases: ResultCase[];
}

export type ParseResultsOutcome = { ok: true; value: RunResults } | { ok: false; error: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fail = (error: string): ParseResultsOutcome => ({ ok: false, error });

/**
 * Validates the text of a results.json file. Content is treated as data only and
 * checked for shape; this function never throws on malformed input.
 */
export function parseResults(text: string): ParseResultsOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (e) {
    return fail(`results.json is not valid JSON: ${e instanceof Error ? e.message : 'parse error'}`);
  }
  if (!isRecord(parsed)) return fail('results.json must be a JSON object');

  if (typeof parsed.goldenPath !== 'string' || parsed.goldenPath.trim() === '') {
    return fail('results.json goldenPath must be a non-empty string');
  }
  if (!Array.isArray(parsed.cases)) return fail('results.json cases must be an array');

  const cases: ResultCase[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < parsed.cases.length; i += 1) {
    const item: unknown = parsed.cases[i];
    const where = `results.json cases[${i}]`;
    if (!isRecord(item)) return fail(`${where} must be an object`);
    if (typeof item.id !== 'string' || item.id.trim() === '') {
      return fail(`${where} id must be a non-empty string`);
    }
    if (item.status !== 'ok' && item.status !== 'error') {
      return fail(`${where} status must be "ok" or "error"`);
    }
    if (seen.has(item.id)) return fail(`results.json has duplicate case id "${item.id}"`);
    seen.add(item.id);

    const retrieved: RetrievedItem[] = [];
    if (item.status === 'ok') {
      if (!Array.isArray(item.retrieved)) return fail(`${where} retrieved must be an array`);
      for (let j = 0; j < item.retrieved.length; j += 1) {
        const r: unknown = item.retrieved[j];
        if (!isRecord(r) || typeof r.source !== 'string') {
          return fail(`${where} retrieved[${j}] must be an object with a string source`);
        }
        retrieved.push({ source: r.source });
      }
    }
    cases.push({ id: item.id, status: item.status, retrieved });
  }
  return { ok: true, value: { goldenPath: parsed.goldenPath, cases } };
}

/** A relative golden path resolves against the working directory; an absolute one is used as is. */
export function resolveGoldenPath(goldenPath: string): string {
  return path.resolve(goldenPath);
}
