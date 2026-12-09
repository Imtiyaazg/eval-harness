import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseCases } from './cases.js';
import { writeScores } from './results.js';
import type { CaseEntry } from './runner.js';
import { scoreRun, type ResultsInput } from './score.js';

export interface ScoreIo {
  out(s: string): void;
  err(s: string): void;
}

export const SCORE_USAGE = 'usage: eval-harness score <run-dir> [--golden <path>]';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const reason = (e: unknown): string => {
  const code = (e as NodeJS.ErrnoException).code;
  return code ?? (e instanceof Error ? e.message : 'unknown error');
};

interface ScoreArgs {
  runDir: string;
  golden?: string;
}

function parseArgs(args: string[]): ScoreArgs | undefined {
  let runDir: string | undefined;
  let golden: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === '--golden') {
      const v = args[i + 1];
      if (v === undefined || v === '' || golden !== undefined) return undefined;
      golden = v;
      i++;
    } else if (a.startsWith('--') || runDir !== undefined || a === '') {
      return undefined;
    } else {
      runDir = a;
    }
  }
  return runDir === undefined ? undefined : { runDir, golden };
}

/** Checks the fields of `results.json` that scoring needs. Returns an error text or the input. */
function shapeCheck(doc: unknown): ResultsInput | string {
  if (!isRecord(doc)) return 'results.json is not a JSON object';
  const golden = doc.golden;
  if (!isRecord(golden) || typeof golden.sha256 !== 'string') {
    return "results.json has no string 'golden.sha256'";
  }
  if (!Array.isArray(doc.cases)) return "results.json has no 'cases' array";
  for (const entry of doc.cases as unknown[]) {
    if (!isRecord(entry) || typeof entry.caseId !== 'string' || typeof entry.status !== 'string') {
      return "results.json has a case entry without a string 'caseId' and 'status'";
    }
  }
  return {
    runId: typeof doc.runId === 'string' ? doc.runId : '',
    golden: {
      path: typeof golden.path === 'string' ? golden.path : '',
      sha256: golden.sha256,
    },
    cases: doc.cases as CaseEntry[],
  };
}

/**
 * Scores one run. Returns 0 on success, 1 when the inputs cannot be scored,
 * 2 for a usage error. Writes `scores.json` only on success. Never throws.
 */
export async function runScore(args: string[], io: ScoreIo): Promise<number> {
  const parsed = parseArgs(args);
  if (!parsed) {
    io.err(SCORE_USAGE);
    return 2;
  }
  const { runDir } = parsed;
  const resultsPath = join(runDir, 'results.json');

  let resultsText: string;
  try {
    resultsText = await readFile(resultsPath, 'utf8');
  } catch (e) {
    io.err(`error: cannot read results file "${resultsPath}": ${reason(e)}`);
    return 1;
  }
  let doc: unknown;
  try {
    doc = JSON.parse(resultsText);
  } catch {
    io.err(`error: results file "${resultsPath}" is not valid JSON`);
    return 1;
  }
  const results = shapeCheck(doc);
  if (typeof results === 'string') {
    io.err(`error: ${results}`);
    return 1;
  }

  const seen = new Set<string>();
  for (const entry of results.cases) {
    if (seen.has(entry.caseId)) {
      io.err(`error: duplicate case id '${entry.caseId}' in results.json`);
      return 1;
    }
    seen.add(entry.caseId);
  }

  const goldenPath = parsed.golden ?? results.golden.path;
  let bytes: Buffer;
  try {
    bytes = await readFile(goldenPath);
  } catch (e) {
    io.err(`error: cannot read golden file "${goldenPath}": ${reason(e)}`);
    return 1;
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== results.golden.sha256) {
    io.err(
      `error: golden file "${goldenPath}" sha256 ${sha256} differs from the ${results.golden.sha256} recorded in results.json`,
    );
    return 1;
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    io.err(`error: golden file "${goldenPath}" is not valid UTF-8`);
    return 1;
  }
  const { cases, errors } = parseCases(text);
  if (errors.length > 0) {
    for (const { line, message } of errors) {
      io.err(line > 0 ? `golden file line ${line}: ${message}` : `golden file: ${message}`);
    }
    io.err(`error: golden file "${goldenPath}" is invalid (${errors.length} error(s))`);
    return 1;
  }

  const goldenIds = new Set(cases.map((c) => c.id));
  for (const entry of results.cases) {
    if (!goldenIds.has(entry.caseId)) {
      io.err(`error: case id '${entry.caseId}' in results.json is not in the golden set`);
      return 1;
    }
  }

  const scores = scoreRun(results, cases);
  try {
    const path = await writeScores(runDir, scores);
    const g = scores.generation;
    io.out(
      `score ${results.runId}: ${g.overall.scored} scored, ${g.unscored.count} unscored\nscores: ${path}`,
    );
    return 0;
  } catch (e) {
    io.err(`error: cannot write scores: ${reason(e)}`);
    return 1;
  }
}
