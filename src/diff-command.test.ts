import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DIFF_USAGE, runDiff } from './diff-command.js';

let root: string;
let baseDir: string;
let newDir: string;
let out: string[];
let err: string[];
const io = {
  out: (s: string) => void out.push(s),
  err: (s: string) => void err.push(s),
};

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

interface FixtureCase {
  caseId: string;
  type?: string;
  scored?: boolean;
  pass?: boolean;
  unscoredReason?: string;
}

function scoresDoc(runId: string, sha256: string, cases: FixtureCase[], hit1: number | null = 0.5) {
  return {
    runId,
    golden: { path: 'g.jsonl', sha256 },
    generation: {
      overall: { abstention: { accuracy: 1 }, citation: { rate: null }, mentions: { mean: 0.5 } },
      byType: { 'single-chunk': { abstention: { accuracy: 1 } } },
      cases: cases.map((c) => {
        const scored = c.scored ?? true;
        return scored
          ? {
              caseId: c.caseId,
              type: c.type ?? 'single-chunk',
              scored,
              abstention: { correct: c.pass ?? true },
            }
          : {
              caseId: c.caseId,
              type: c.type ?? 'single-chunk',
              scored,
              unscoredReason: c.unscoredReason ?? 'target error',
            };
      }),
    },
    retrieval: {
      overall: { meanHit1: hit1, meanHit3: 1, meanHit5: 1, meanMrr: 0.5, meanRecall: null },
      byType: { 'single-chunk': { meanHit1: hit1 } },
    },
  };
}

async function put(dir: string, doc: unknown): Promise<void> {
  await writeFile(join(dir, 'scores.json'), JSON.stringify(doc));
}

async function snapshot(dir: string): Promise<Record<string, string>> {
  const snap: Record<string, string> = {};
  for (const name of (await readdir(dir)).sort()) {
    snap[name] = await readFile(join(dir, name), 'utf8');
  }
  return snap;
}

const readDiffJson = async () =>
  JSON.parse(await readFile(join(newDir, 'diff.json'), 'utf8')) as Record<string, unknown>;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'diff-cmd-'));
  baseDir = join(root, 'base');
  newDir = join(root, 'new');
  await mkdir(baseDir);
  await mkdir(newDir);
  out = [];
  err = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const noDiffFiles = () => {
  expect(existsSync(join(newDir, 'diff.json'))).toBe(false);
  expect(existsSync(join(newDir, 'diff.json.tmp'))).toBe(false);
};

describe('runDiff', () => {
  it('exits 0, prints a summary and writes diff.json (S3 forced=false, regression listed)', async () => {
    await put(baseDir, scoresDoc('r1', HASH_A, [{ caseId: 'c1', pass: true }, { caseId: 'c2' }], 0.5));
    await put(newDir, scoresDoc('r2', HASH_A, [{ caseId: 'c1', pass: false }, { caseId: 'c2' }], 0.25));
    const before = await snapshot(baseDir);

    expect(await runDiff([baseDir, newDir], io)).toBe(0);

    const text = out.join('\n');
    expect(text).toContain('regressions 1');
    expect(text).toContain('c1 (single-chunk)');
    expect(text).toContain('-0.250');
    expect(text).toContain('overall');
    expect(err).toEqual([]);
    const doc = await readDiffJson();
    expect(doc.forced).toBe(false);
    expect(doc.baseline).toMatchObject({ runId: 'r1', sha256: HASH_A });
    expect(doc.new).toMatchObject({ runId: 'r2', sha256: HASH_A });
    expect(doc.regressions).toEqual([{ caseId: 'c1', type: 'single-chunk' }]);
    expect(existsSync(join(newDir, 'diff.json.tmp'))).toBe(false);
    expect(await snapshot(baseDir)).toEqual(before);
  });

  it('prints a dash for null deltas and reports only-in and not-comparable cases', async () => {
    await put(baseDir, scoresDoc('r1', HASH_A, [{ caseId: 'c3' }, { caseId: 'c5' }]));
    await put(
      newDir,
      scoresDoc('r2', HASH_A, [{ caseId: 'c4' }, { caseId: 'c5', scored: false }]),
    );
    expect(await runDiff([baseDir, newDir], io)).toBe(0);
    const text = out.join('\n');
    expect(text).toContain('only in baseline:');
    expect(text).toContain('c3 (single-chunk)');
    expect(text).toContain('only in new:');
    expect(text).toContain('c4 (single-chunk)');
    expect(text).toContain('not comparable:');
    expect(text).toContain('c5 (single-chunk) baseline: scored; new: target error');
    const doc = await readDiffJson();
    expect(doc.regressions).toEqual([]);
  });

  it('refuses different golden hashes without --force (exit 1, both hashes, no diff.json)', async () => {
    await put(baseDir, scoresDoc('r1', HASH_A, [{ caseId: 'c1' }]));
    await put(newDir, scoresDoc('r2', HASH_B, [{ caseId: 'c1' }]));
    expect(await runDiff([baseDir, newDir], io)).toBe(1);
    const e = err.join('\n');
    expect(e).toContain(HASH_A);
    expect(e).toContain(HASH_B);
    expect(out).toEqual([]);
    noDiffFiles();
  });

  it('proceeds with --force, warns, and records forced and both hashes', async () => {
    await put(baseDir, scoresDoc('r1', HASH_A, [{ caseId: 'c1' }]));
    await put(newDir, scoresDoc('r2', HASH_B, [{ caseId: 'c1' }]));
    expect(await runDiff(['--force', baseDir, newDir], io)).toBe(0);
    expect(err.join('\n')).toContain('warning');
    const doc = await readDiffJson();
    expect(doc.forced).toBe(true);
    expect(doc.baseline).toMatchObject({ sha256: HASH_A });
    expect(doc.new).toMatchObject({ sha256: HASH_B });
    expect(existsSync(join(newDir, 'diff.json.tmp'))).toBe(false);
  });

  it('--force with equal hashes is silent and records forced false', async () => {
    await put(baseDir, scoresDoc('r1', HASH_A, [{ caseId: 'c1' }]));
    await put(newDir, scoresDoc('r2', HASH_A, [{ caseId: 'c1' }]));
    expect(await runDiff([baseDir, newDir, '--force'], io)).toBe(0);
    expect(err).toEqual([]);
    expect((await readDiffJson()).forced).toBe(false);
  });

  it('identical runs show no changes and zero deltas (S4)', async () => {
    const cases = [{ caseId: 'c1' }, { caseId: 'c2', pass: false }];
    await put(baseDir, scoresDoc('r1', HASH_A, cases));
    await put(newDir, scoresDoc('r2', HASH_A, cases));
    expect(await runDiff([baseDir, newDir], io)).toBe(0);
    const doc = (await readDiffJson()) as {
      counts: Record<string, number>;
      deltas: { overall: { retrieval: { meanHit1: number } } };
    };
    expect(doc.counts).toMatchObject({ regressions: 0, improvements: 0, unchanged: 2 });
    expect(doc.deltas.overall.retrieval.meanHit1).toBe(0);
  });

  it.each([
    ['missing scores.json in the new run', 'new-missing'],
    ['missing scores.json in the baseline', 'base-missing'],
    ['invalid JSON in the new run', 'new-invalid'],
    ['wrong shape in the new run', 'new-shape'],
  ])('exits 1 and names the file: %s (S8)', async (_label, mode) => {
    await put(baseDir, scoresDoc('r1', HASH_A, [{ caseId: 'c1' }]));
    await put(newDir, scoresDoc('r2', HASH_A, [{ caseId: 'c1' }]));
    let bad = newDir;
    if (mode === 'new-missing') await rm(join(newDir, 'scores.json'));
    if (mode === 'base-missing') {
      await rm(join(baseDir, 'scores.json'));
      bad = baseDir;
    }
    if (mode === 'new-invalid') await writeFile(join(newDir, 'scores.json'), '{not json');
    if (mode === 'new-shape') await put(newDir, { runId: 'x' });

    expect(await runDiff([baseDir, newDir], io)).toBe(1);
    expect(err.join('\n')).toContain(join(bad, 'scores.json'));
    noDiffFiles();
  });

  it.each([
    ['no arguments', []],
    ['one directory', ['a']],
    ['three directories', ['a', 'b', 'c']],
    ['unknown flag', ['a', 'b', '--bogus']],
    ['repeated --force', ['a', 'b', '--force', '--force']],
    ['empty argument', ['a', '']],
  ])('exits 2 with the usage line: %s (S9)', async (_label, args) => {
    expect(await runDiff(args, io)).toBe(2);
    expect(err).toEqual([DIFF_USAGE]);
    expect(out).toEqual([]);
  });

  it('does not write anything on a usage error', async () => {
    await put(baseDir, scoresDoc('r1', HASH_A, [{ caseId: 'c1' }]));
    await put(newDir, scoresDoc('r2', HASH_A, [{ caseId: 'c1' }]));
    expect(await runDiff([baseDir, newDir, '--bogus'], io)).toBe(2);
    noDiffFiles();
  });

  it('overwrites an existing diff.json, leaves no temp file and keeps the baseline unchanged (S10)', async () => {
    await put(baseDir, scoresDoc('r1', HASH_A, [{ caseId: 'c1' }]));
    await put(newDir, scoresDoc('r2', HASH_A, [{ caseId: 'c1' }]));
    await writeFile(join(newDir, 'diff.json'), 'stale');
    const before = await snapshot(baseDir);

    expect(await runDiff([baseDir, newDir], io)).toBe(0);

    const doc = await readDiffJson();
    expect(doc.baseline).toMatchObject({ runId: 'r1' });
    expect(await readdir(newDir)).not.toContain('diff.json.tmp');
    expect(await snapshot(baseDir)).toEqual(before);
  });

  it('keeps an existing diff.json when the new diff fails (hash mismatch)', async () => {
    await put(baseDir, scoresDoc('r1', HASH_A, [{ caseId: 'c1' }]));
    await put(newDir, scoresDoc('r2', HASH_B, [{ caseId: 'c1' }]));
    await writeFile(join(newDir, 'diff.json'), 'old');
    expect(await runDiff([baseDir, newDir], io)).toBe(1);
    expect(await readFile(join(newDir, 'diff.json'), 'utf8')).toBe('old');
  });

  it('exits 1 when diff.json cannot be written and leaves no temp file', async () => {
    await put(baseDir, scoresDoc('r1', HASH_A, [{ caseId: 'c1' }]));
    await put(newDir, scoresDoc('r2', HASH_A, [{ caseId: 'c1' }]));
    await mkdir(join(newDir, 'diff.json'));
    expect(await runDiff([baseDir, newDir], io)).toBe(1);
    expect(err.join('\n')).toContain('cannot write diff');
    expect(existsSync(join(newDir, 'diff.json.tmp'))).toBe(false);
  });
});
