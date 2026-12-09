import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { runScore, SCORE_USAGE, type ScoreDeps } from './score-command.js';
import type { Io } from './validate-command.js';

const golden = (o: Record<string, unknown>): string =>
  JSON.stringify({
    question: 'q',
    referenceAnswer: null,
    mustMention: [],
    shouldAbstain: false,
    ...o,
  });

const GOLDEN =
  [
    golden({ id: 'g-1', type: 'single-chunk', expectedSources: ['a.md'] }),
    golden({ id: 'g-2', type: 'multi-chunk', expectedSources: ['a.md', 'b.md'] }),
    golden({ id: 'g-3', type: 'unanswerable', expectedSources: [], shouldAbstain: true }),
    golden({ id: 'g-4', type: 'single-chunk', expectedSources: ['c.md'] }),
  ].join('\n') + '\n';

const src = (...s: string[]) => s.map((source) => ({ source }));

const RESULTS = (goldenPath: string, extra: unknown[] = []): string =>
  JSON.stringify({
    golden: { path: goldenPath },
    cases: [
      { caseId: 'g-1', status: 'ok', body: { retrieved: src('x.md', 'y.md', 'a.md') } },
      { caseId: 'g-2', status: 'ok', body: { retrieved: src('a.md') } },
      { caseId: 'g-3', status: 'ok', body: { retrieved: src('z.md') } },
      { caseId: 'g-4', status: 'timeout' },
      ...extra,
    ],
  });

function capture(): Io & { stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return { stdout, stderr, out: (s) => stdout.push(s), err: (s) => stderr.push(s) };
}

/** In-memory fake file system. */
function memFs(files: Record<string, string>, dirs: string[]): ScoreDeps & { written: Map<string, string> } {
  const written = new Map<string, string>();
  return {
    written,
    readFile: (p) => {
      const v = files[p];
      if (v === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return v;
    },
    writeFile: (p, d) => void written.set(p, d),
    isDirectory: (p) => dirs.includes(p),
  };
}

const RUN = 'run1';
const RES = path.join(RUN, 'results.json');
const GOLD = path.resolve('golden.jsonl');

describe('runScore', () => {
  it('S8: writes scores.json, prints a table and leaves inputs unchanged', () => {
    const files = { [RES]: RESULTS('golden.jsonl'), [GOLD]: GOLDEN };
    const before = { ...files };
    const deps = memFs(files, [RUN]);
    const io = capture();

    expect(runScore([RUN], io, deps)).toBe(0);

    const out = deps.written.get(path.join(RUN, 'scores.json'));
    expect(out).toBeDefined();
    const report = JSON.parse(out as string);
    expect(report.overall).toMatchObject({ scored: 2, skipped: 1, errors: 1 });
    expect(report.cases).toHaveLength(4);
    expect(report.byType['single-chunk']).toMatchObject({ scored: 1, errors: 1 });
    expect(io.stdout[0]).toContain('hit@1');
    expect(io.stdout.join('\n')).toContain('overall');
    expect(io.stderr).toEqual([]);
    expect(files).toEqual(before);
    expect(deps.written.size).toBe(1);
  });

  it('S8: real files are byte-identical after a run', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'score-'));
    try {
      const goldenFile = path.join(dir, 'golden.jsonl');
      const runDir = path.join(dir, 'run');
      fs.mkdirSync(runDir);
      fs.writeFileSync(goldenFile, GOLDEN);
      fs.writeFileSync(path.join(runDir, 'results.json'), RESULTS(goldenFile));
      const g0 = fs.readFileSync(goldenFile);
      const r0 = fs.readFileSync(path.join(runDir, 'results.json'));

      expect(runScore([runDir], capture())).toBe(0);

      expect(fs.readFileSync(goldenFile).equals(g0)).toBe(true);
      expect(fs.readFileSync(path.join(runDir, 'results.json')).equals(r0)).toBe(true);
      expect(fs.existsSync(path.join(runDir, 'scores.json'))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  const bad: [string, Record<string, string>, string[], RegExp][] = [
    ['missing runDir', {}, [], /run directory/],
    ['missing results.json', { [GOLD]: GOLDEN }, [RUN], /cannot read file .*results\.json/],
    ['malformed results.json', { [RES]: '{nope', [GOLD]: GOLDEN }, [RUN], /not valid JSON/],
    ['missing golden file', { [RES]: RESULTS('golden.jsonl') }, [RUN], /cannot read golden file/],
    ['bad golden', { [RES]: RESULTS('golden.jsonl'), [GOLD]: '{bad\n' }, [RUN], /golden/],
    [
      'unknown id',
      { [RES]: RESULTS('golden.jsonl', [{ caseId: 'nope', status: 'ok', body: { retrieved: [] } }]), [GOLD]: GOLDEN },
      [RUN],
      /"nope" in results\.json is not in the golden file/,
    ],
  ];
  it.each(bad)('S9: %s exits 1 with a message and writes no scores.json', (_n, files, dirs, msg) => {
    const deps = memFs(files, dirs);
    const io = capture();

    expect(runScore([RUN], io, deps)).toBe(1);
    expect(io.stderr.join('\n')).toMatch(msg);
    expect(io.stdout).toEqual([]);
    expect(deps.written.size).toBe(0);
  });

  it('a write failure exits 1', () => {
    const deps = memFs({ [RES]: RESULTS('golden.jsonl'), [GOLD]: GOLDEN }, [RUN]);
    deps.writeFile = () => {
      throw Object.assign(new Error('x'), { code: 'EACCES' });
    };
    const io = capture();
    expect(runScore([RUN], io, deps)).toBe(1);
    expect(io.stderr[0]).toContain('EACCES');
  });

  it('usage errors exit 2', () => {
    for (const args of [[], [''], ['a', 'b']]) {
      const io = capture();
      expect(runScore(args, io, memFs({}, []))).toBe(2);
      expect(io.stderr).toEqual([SCORE_USAGE]);
    }
  });
});
