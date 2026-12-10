import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

/** Run id: `YYYYMMDDTHHMMSSZ-<6 hex chars>` (UTC time plus 3 random bytes). */
export function makeRunId(now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');
  return `${stamp}-${randomBytes(3).toString('hex')}`;
}

/**
 * Creates `outDir` (recursively), then `<outDir>/<runId>` non-recursively so an
 * existing run dir fails instead of being overwritten. Writes `results.json`
 * through a temp file and a rename, so no partial `results.json` is left behind.
 * Returns the path of `results.json`. Throws on any failure.
 */
export async function writeResults(
  outDir: string,
  runId: string,
  doc: unknown,
): Promise<string> {
  await mkdir(outDir, { recursive: true });
  const runDir = join(outDir, runId);
  await mkdir(runDir);

  const finalPath = join(runDir, 'results.json');
  const tmpPath = join(runDir, 'results.json.tmp');
  try {
    const json = JSON.stringify(doc, null, 2);
    await writeFile(tmpPath, `${json}\n`, { flag: 'wx' });
    await rename(tmpPath, finalPath);
  } catch (err) {
    await rm(tmpPath, { force: true });
    throw err;
  }
  return finalPath;
}

/**
 * Writes `<runDir>/scores.json` through a temp file and a rename. An existing
 * `scores.json` is overwritten, so a re-score works. `runDir` must exist.
 * Leaves no temp file on failure. Returns the path of `scores.json`. Throws on any failure.
 */
export async function writeScores(runDir: string, doc: unknown): Promise<string> {
  const finalPath = join(runDir, 'scores.json');
  const tmpPath = join(runDir, 'scores.json.tmp');
  try {
    const json = JSON.stringify(doc, null, 2);
    await writeFile(tmpPath, `${json}\n`);
    await rename(tmpPath, finalPath);
  } catch (err) {
    await rm(tmpPath, { force: true });
    throw err;
  }
  return finalPath;
}

/**
 * Writes `<runDir>/diff.json` through a temp file and a rename. An existing
 * `diff.json` is overwritten, so a re-diff works. `runDir` must exist.
 * Leaves no temp file on failure. Returns the path of `diff.json`. Throws on any failure.
 */
export async function writeDiff(runDir: string, doc: unknown): Promise<string> {
  const finalPath = join(runDir, 'diff.json');
  const tmpPath = join(runDir, 'diff.json.tmp');
  try {
    const json = JSON.stringify(doc, null, 2);
    await writeFile(tmpPath, `${json}\n`);
    await rename(tmpPath, finalPath);
  } catch (err) {
    await rm(tmpPath, { force: true });
    throw err;
  }
  return finalPath;
}

export type ScoreStatus = 'ok' | 'error';

export interface RetrievedItem {
  source: string;
}

export interface ResultCase {
  id: string;
  status: ScoreStatus;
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
 * Validates the text of a results.json file written by `run`. Content is treated as
 * data only and checked for shape; this function never throws on malformed input.
 * Any case status other than `ok` is reported as `error`.
 */
export function parseResults(text: string): ParseResultsOutcome {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch (e) {
    return fail(`results.json is not valid JSON: ${e instanceof Error ? e.message : 'parse error'}`);
  }
  if (!isRecord(parsed)) return fail('results.json must be a JSON object');

  const golden = parsed.golden;
  if (!isRecord(golden) || typeof golden.path !== 'string' || golden.path.trim() === '') {
    return fail('results.json golden.path must be a non-empty string');
  }
  if (!Array.isArray(parsed.cases)) return fail('results.json cases must be an array');

  const cases: ResultCase[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < parsed.cases.length; i += 1) {
    const item: unknown = parsed.cases[i];
    const where = `results.json cases[${i}]`;
    if (!isRecord(item)) return fail(`${where} must be an object`);
    if (typeof item.caseId !== 'string' || item.caseId.trim() === '') {
      return fail(`${where} caseId must be a non-empty string`);
    }
    if (typeof item.status !== 'string' || item.status === '') {
      return fail(`${where} status must be a non-empty string`);
    }
    if (seen.has(item.caseId)) return fail(`results.json has duplicate case id "${item.caseId}"`);
    seen.add(item.caseId);

    const retrieved: RetrievedItem[] = [];
    if (item.status === 'ok') {
      const list = isRecord(item.body) ? item.body.retrieved : undefined;
      if (!Array.isArray(list)) return fail(`${where} body.retrieved must be an array`);
      for (let j = 0; j < list.length; j += 1) {
        const r: unknown = list[j];
        if (!isRecord(r) || typeof r.source !== 'string') {
          return fail(`${where} body.retrieved[${j}] must be an object with a string source`);
        }
        retrieved.push({ source: r.source });
      }
    }
    cases.push({ id: item.caseId, status: item.status === 'ok' ? 'ok' : 'error', retrieved });
  }
  return { ok: true, value: { goldenPath: golden.path, cases } };
}

/** A relative golden path resolves against the working directory; an absolute one is used as is. */
export function resolveGoldenPath(goldenPath: string): string {
  return resolve(goldenPath);
}
