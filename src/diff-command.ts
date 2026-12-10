import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  diffScores,
  parseScores,
  type CaseRef,
  type MetricGroup,
  type ParsedScores,
} from './diff.js';
import { writeDiff } from './results.js';

export interface DiffIo {
  out(s: string): void;
  err(s: string): void;
}

export const DIFF_USAGE = 'usage: eval-harness diff <baselineRunDir> <newRunDir> [--force]';

interface DiffArgs {
  baselineDir: string;
  newDir: string;
  force: boolean;
}

function parseArgs(args: string[]): DiffArgs | undefined {
  const dirs: string[] = [];
  let force = false;
  for (const a of args) {
    if (a === '--force') {
      if (force) return undefined;
      force = true;
    } else if (a === '' || a.startsWith('--')) {
      return undefined;
    } else {
      dirs.push(a);
    }
  }
  if (dirs.length !== 2) return undefined;
  return { baselineDir: dirs[0] as string, newDir: dirs[1] as string, force };
}

const reason = (e: unknown): string => {
  const code = (e as NodeJS.ErrnoException).code;
  return code ?? (e instanceof Error ? e.message : 'unknown error');
};

const num = (v: number | null): string => (v === null ? '-' : v.toFixed(3));

function row(cells: string[]): string {
  return cells
    .map((c, i) => (i === 0 ? c.padEnd(16) : c.padStart(9)))
    .join(' ')
    .trimEnd();
}

function deltaRow(name: string, g: MetricGroup): string {
  return row([
    name,
    num(g.retrieval.meanHit1),
    num(g.retrieval.meanHit3),
    num(g.retrieval.meanHit5),
    num(g.retrieval.meanMrr),
    num(g.retrieval.meanRecall),
    num(g.generation.abstentionAccuracy),
    num(g.generation.citationRate),
    num(g.generation.meanMention),
  ]);
}

type Loaded = { ok: true; scores: ParsedScores } | { ok: false; error: string };

async function load(dir: string): Promise<Loaded> {
  const path = join(dir, 'scores.json');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    return { ok: false, error: `error: cannot read scores file "${path}": ${reason(e)}` };
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return { ok: false, error: `error: scores file "${path}" is not valid JSON` };
  }
  const parsed = parseScores(doc);
  if (!parsed.ok) {
    return { ok: false, error: `error: scores file "${path}" is unusable: ${parsed.error}` };
  }
  return { ok: true, scores: parsed.scores };
}

function ids(label: string, list: CaseRef[], io: DiffIo): void {
  if (list.length === 0) return;
  io.out(`${label}:`);
  for (const c of list) io.out(`  ${c.caseId} (${c.type})`);
}

/**
 * Diffs two scored runs. Returns 0 on a completed diff (even with regressions),
 * 1 when inputs are unusable or the golden hashes differ without --force,
 * 2 for a usage error. Writes `<newRunDir>/diff.json` only on success. Never throws.
 */
export async function runDiff(args: string[], io: DiffIo): Promise<number> {
  const parsed = parseArgs(args);
  if (!parsed) {
    io.err(DIFF_USAGE);
    return 2;
  }
  const { baselineDir, newDir, force } = parsed;

  const base = await load(baselineDir);
  if (!base.ok) {
    io.err(base.error);
    return 1;
  }
  const next = await load(newDir);
  if (!next.ok) {
    io.err(next.error);
    return 1;
  }

  const hashesDiffer = base.scores.sha256 !== next.scores.sha256;
  if (hashesDiffer && !force) {
    io.err(
      `error: golden sha256 differs: baseline ${base.scores.sha256}, new ${next.scores.sha256}; use --force to compare anyway`,
    );
    return 1;
  }
  if (hashesDiffer) {
    io.err(
      `warning: golden sha256 differs (baseline ${base.scores.sha256}, new ${next.scores.sha256}); comparing anyway because of --force`,
    );
  }

  const doc = diffScores(
    { scores: base.scores, dir: baselineDir },
    { scores: next.scores, dir: newDir },
    { forced: force && hashesDiffer },
  );

  let path: string;
  try {
    path = await writeDiff(newDir, doc);
  } catch (e) {
    io.err(`error: cannot write diff: ${reason(e)}`);
    return 1;
  }

  const c = doc.counts;
  io.out(`diff ${doc.baseline.runId} -> ${doc.new.runId}`);
  io.out(
    `regressions ${c.regressions}, improvements ${c.improvements}, unchanged ${c.unchanged}, not comparable ${c.notComparable}, only in baseline ${c.onlyInBaseline}, only in new ${c.onlyInNew}`,
  );
  io.out('deltas (new - baseline):');
  io.out(
    row(['group', 'hit@1', 'hit@3', 'hit@5', 'MRR', 'recall', 'abstain', 'citation', 'mention']),
  );
  io.out(deltaRow('overall', doc.deltas.overall));
  for (const [type, g] of Object.entries(doc.deltas.byType)) io.out(deltaRow(type, g));
  ids('regressions', doc.regressions, io);
  ids('improvements', doc.improvements, io);
  if (doc.notComparable.length > 0) {
    io.out('not comparable:');
    for (const n of doc.notComparable) {
      io.out(
        `  ${n.caseId} (${n.type}) baseline: ${n.baselineReason ?? 'scored'}; new: ${n.newReason ?? 'scored'}`,
      );
    }
  }
  ids('only in baseline', doc.onlyInBaseline, io);
  ids('only in new', doc.onlyInNew, io);
  io.out(`diff: ${path}`);
  return 0;
}
