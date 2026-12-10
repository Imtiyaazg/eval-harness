import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseCases, type GoldenCase } from './cases.js';
import type { JudgeProvider } from './judge.js';
import { JudgeConfigError, loadJudgeConfig, redact, type JudgeConfig } from './judge-config.js';
import { judgeRun, type JudgeDoc } from './judge-score.js';
import { OpenRouterJudgeProvider } from './openrouter-judge.js';
import { writeScores } from './results.js';
import {
  scoreAll,
  type Aggregates,
  type Group as RetrievalGroup,
  type ScoreInput,
} from './retrieval-metrics.js';
import type { CaseEntry } from './runner.js';
import { scoreRun, type ResultsInput } from './score.js';

export interface ScoreIo {
  out(s: string): void;
  err(s: string): void;
}

export const SCORE_USAGE = 'usage: eval-harness score <run-dir> [--golden <path>] [--judge]';

/** Injectable dependencies; the defaults use no environment and the real OpenRouter provider. */
export interface ScoreDeps {
  /** Environment read only when `--judge` is given. */
  env?: Record<string, string | undefined>;
  /** Builds the judge provider from validated config. Tests inject a fake. */
  createJudgeProvider?: (config: JudgeConfig) => JudgeProvider;
}

const defaultJudgeProvider = (config: JudgeConfig): JudgeProvider =>
  new OpenRouterJudgeProvider({ apiKey: config.apiKey, model: config.model });

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const reason = (e: unknown): string => {
  const code = (e as NodeJS.ErrnoException).code;
  return code ?? (e instanceof Error ? e.message : 'unknown error');
};

interface ScoreArgs {
  runDir: string;
  golden?: string;
  judge: boolean;
}

function parseArgs(args: string[]): ScoreArgs | undefined {
  let runDir: string | undefined;
  let golden: string | undefined;
  let judge = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === '--judge') {
      if (judge) return undefined;
      judge = true;
    } else if (a === '--golden') {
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
  return runDir === undefined ? undefined : { runDir, golden, judge };
}

const num = (v: number | null): string => (v === null ? '-' : v.toFixed(3));

function row(cells: string[]): string {
  return cells.map((c, i) => (i === 0 ? c.padEnd(16) : c.padStart(9))).join(' ').trimEnd();
}

export function formatTable(report: Aggregates): string[] {
  const line = (name: string, g: RetrievalGroup): string =>
    row([
      name,
      String(g.scored),
      String(g.skipped),
      String(g.errors),
      num(g.meanHit1),
      num(g.meanHit3),
      num(g.meanHit5),
      num(g.meanMrr),
      `${num(g.meanRecall)} (${g.recallCases})`,
    ]);
  return [
    row(['group', 'scored', 'skipped', 'errors', 'hit@1', 'hit@3', 'hit@5', 'MRR', 'recall (n)']),
    line('overall', report.overall),
    ...Object.entries(report.byType).map(([type, g]) => line(type, g)),
  ];
}

/** Joins run outcomes with golden expectations. A case without a `retrieved` array of `{source}` items has no ranked sources. */
function retrievalInputs(entries: CaseEntry[], golden: GoldenCase[]): ScoreInput[] {
  const byId = new Map(golden.map((c) => [c.id, c]));
  return entries.map((entry) => {
    const g = byId.get(entry.caseId) as GoldenCase;
    const list = isRecord(entry.body) ? entry.body.retrieved : undefined;
    const retrieved = Array.isArray(list)
      ? list.flatMap((r: unknown) => (isRecord(r) && typeof r.source === 'string' ? [r.source] : []))
      : [];
    return {
      id: entry.caseId,
      type: g.type,
      outcome: entry.status === 'ok' ? 'ok' : 'error',
      expectedSources: g.expectedSources,
      retrieved,
    };
  });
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
export async function runScore(
  args: string[],
  io: ScoreIo,
  deps: ScoreDeps = {},
): Promise<number> {
  const parsed = parseArgs(args);
  if (!parsed) {
    io.err(SCORE_USAGE);
    return 2;
  }
  // Check judge config before any file read or HTTP call. Messages name the variable only.
  let judgeConfig: JudgeConfig | undefined;
  if (parsed.judge) {
    try {
      judgeConfig = loadJudgeConfig(deps.env ?? {});
    } catch (e) {
      io.err(`error: ${e instanceof JudgeConfigError ? e.message : 'invalid judge configuration'}`);
      return 2;
    }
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

  const generationScores = scoreRun(results, cases);
  const retrieval = scoreAll(retrievalInputs(results.cases, cases));
  let judge: JudgeDoc | undefined;
  if (judgeConfig) {
    try {
      const provider = (deps.createJudgeProvider ?? defaultJudgeProvider)(judgeConfig);
      judge = await judgeRun(results, cases, provider, judgeConfig.model);
    } catch (e) {
      io.err(`error: judge failed: ${redact(reason(e), judgeConfig.apiKey)}`);
      return 1;
    }
  }
  const scores = judge
    ? { ...generationScores, retrieval, judge }
    : { ...generationScores, retrieval };
  try {
    const path = await writeScores(runDir, scores);
    const g = scores.generation;
    io.out(
      `score ${results.runId}: ${g.overall.scored} scored, ${g.unscored.count} unscored\nscores: ${path}`,
    );
    for (const l of formatTable(retrieval)) io.out(l);
    if (judge) {
      const a = judge.aggregate;
      io.out(
        `judge ${judge.model}: ${a.judged} judged, ${a.errors} errors, faithful ${num(a.meanFaithful)}, matches reference ${num(a.meanMatchesReference)}`,
      );
    }
    return 0;
  } catch (e) {
    io.err(`error: cannot write scores: ${reason(e)}`);
    return 1;
  }
}
