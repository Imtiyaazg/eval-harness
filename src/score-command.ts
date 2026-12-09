import * as fs from 'node:fs';
import path from 'node:path';
import { parseCases, type GoldenCase } from './cases.js';
import { parseResults, resolveGoldenPath } from './results.js';
import { scoreAll, type Group, type ScoreInput, type ScoresReport } from './retrieval-metrics.js';
import type { Io, ReadFile } from './validate-command.js';

export const SCORE_USAGE = 'usage: eval-harness score <runDir>';

/** Injectable file system access so tests need no real files. */
export interface ScoreDeps {
  readFile: ReadFile;
  writeFile(path: string, data: string): void;
  isDirectory(path: string): boolean;
}

export const defaultScoreDeps: ScoreDeps = {
  readFile: fs.readFileSync as ReadFile,
  writeFile: (p, data) => fs.writeFileSync(p, data, 'utf8'),
  isDirectory: (p) => {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  },
};

function reason(e: unknown): string {
  const code = (e as NodeJS.ErrnoException).code;
  return code ?? (e instanceof Error ? e.message : 'unknown error');
}

const num = (v: number | null): string => (v === null ? '-' : v.toFixed(3));

function row(cells: string[]): string {
  return cells.map((c, i) => (i === 0 ? c.padEnd(16) : c.padStart(9))).join(' ').trimEnd();
}

export function formatTable(report: ScoresReport): string[] {
  const line = (name: string, g: Group): string =>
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

/** Returns 0 on success, 1 for invalid input or a failed write, 2 for a usage error. Writes nothing until everything is validated. */
export function runScore(args: string[], io: Io, deps: ScoreDeps = defaultScoreDeps): number {
  const runDir = args[0];
  if (runDir === undefined || runDir === '' || args.length > 1) {
    io.err(SCORE_USAGE);
    return 2;
  }

  if (!deps.isDirectory(runDir)) {
    io.err(`error: run directory "${runDir}" does not exist or is not a directory`);
    return 1;
  }

  const resultsPath = path.join(runDir, 'results.json');
  let resultsText: string;
  try {
    resultsText = deps.readFile(resultsPath, 'utf8');
  } catch (e) {
    io.err(`error: cannot read file "${resultsPath}": ${reason(e)}`);
    return 1;
  }
  const parsed = parseResults(resultsText);
  if (!parsed.ok) {
    io.err(`error: ${parsed.error}`);
    return 1;
  }
  const results = parsed.value;

  const goldenPath = resolveGoldenPath(results.goldenPath);
  let goldenText: string;
  try {
    goldenText = deps.readFile(goldenPath, 'utf8');
  } catch (e) {
    io.err(`error: cannot read golden file "${goldenPath}": ${reason(e)}`);
    return 1;
  }
  const golden = parseCases(goldenText);
  if (golden.errors.length > 0) {
    for (const { line, message } of golden.errors) {
      io.err(line > 0 ? `golden line ${line}: ${message}` : `golden: ${message}`);
    }
    io.err(`error: golden file "${goldenPath}" is invalid`);
    return 1;
  }

  const byId = new Map<string, GoldenCase>(golden.cases.map((c) => [c.id, c]));
  const inputs: ScoreInput[] = [];
  for (const r of results.cases) {
    const g = byId.get(r.id);
    if (g === undefined) {
      io.err(`error: case "${r.id}" in results.json is not in the golden file`);
      return 1;
    }
    inputs.push({
      id: r.id,
      type: g.type,
      outcome: r.status,
      expectedSources: g.expectedSources,
      retrieved: r.retrieved.map((x) => x.source),
    });
  }

  const report: ScoresReport = { runDir, goldenPath: results.goldenPath, ...scoreAll(inputs) };

  const scoresPath = path.join(runDir, 'scores.json');
  try {
    deps.writeFile(scoresPath, `${JSON.stringify(report, null, 2)}\n`);
  } catch (e) {
    io.err(`error: cannot write file "${scoresPath}": ${reason(e)}`);
    return 1;
  }

  for (const l of formatTable(report)) io.out(l);
  return 0;
}
