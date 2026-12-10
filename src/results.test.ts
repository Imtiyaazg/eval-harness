import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  makeRunId,
  parseResults,
  resolveGoldenPath,
  writeDiff,
  writeResults,
  writeScores,
} from './results.js';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'results-test-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('makeRunId', () => {
  it('has the YYYYMMDDTHHMMSSZ-<6 hex> format', () => {
    expect(makeRunId()).toMatch(/^\d{8}T\d{6}Z-[0-9a-f]{6}$/);
  });

  it('formats the given time in UTC', () => {
    const id = makeRunId(new Date('2026-12-09T01:02:03.456Z'));
    expect(id.startsWith('20261209T010203Z-')).toBe(true);
  });

  it('produces different ids for the same instant', () => {
    const now = new Date();
    const ids = new Set(Array.from({ length: 20 }, () => makeRunId(now)));
    expect(ids.size).toBeGreaterThan(1);
  });
});

describe('writeResults', () => {
  it('creates the out dir and writes results.json', async () => {
    const out = join(dir, 'nested', 'runs');
    const path = await writeResults(out, 'run-1', { a: 1 });
    expect(path).toBe(join(out, 'run-1', 'results.json'));
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ a: 1 });
    expect(existsSync(`${path}.tmp`)).toBe(false);
  });

  it('does not overwrite an existing run dir', async () => {
    const runDir = join(dir, 'run-1');
    await mkdir(runDir);
    await writeFile(join(runDir, 'results.json'), 'original');
    await expect(writeResults(dir, 'run-1', { a: 1 })).rejects.toThrow();
    expect(await readFile(join(runDir, 'results.json'), 'utf8')).toBe('original');
  });

  it('throws when the out dir cannot be created', async () => {
    const blocker = join(dir, 'file');
    await writeFile(blocker, 'x');
    await expect(writeResults(join(blocker, 'runs'), 'run-1', {})).rejects.toThrow();
  });

  it('writeScores writes scores.json and overwrites an existing one', async () => {
    const path = await writeScores(dir, { a: 1 });
    expect(path).toBe(join(dir, 'scores.json'));
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ a: 1 });
    await writeScores(dir, { a: 2 });
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ a: 2 });
    expect(existsSync(`${path}.tmp`)).toBe(false);
  });

  it('writeScores keeps the old scores.json and leaves no temp file when writing fails', async () => {
    await writeScores(dir, { a: 1 });
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    await expect(writeScores(dir, circular)).rejects.toThrow();
    expect(JSON.parse(await readFile(join(dir, 'scores.json'), 'utf8'))).toEqual({ a: 1 });
    expect(existsSync(join(dir, 'scores.json.tmp'))).toBe(false);
  });

  it('leaves no results.json when writing fails', async () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    await expect(writeResults(dir, 'run-1', circular)).rejects.toThrow();
    expect(existsSync(join(dir, 'run-1', 'results.json'))).toBe(false);
    expect(existsSync(join(dir, 'run-1', 'results.json.tmp'))).toBe(false);
  });
});

describe('writeDiff', () => {
  it('writes diff.json into the run dir', async () => {
    const path = await writeDiff(dir, { a: 1 });
    expect(path).toBe(join(dir, 'diff.json'));
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ a: 1 });
    expect(existsSync(`${path}.tmp`)).toBe(false);
  });

  it('overwrites an existing diff.json', async () => {
    await writeDiff(dir, { a: 1 });
    const path = await writeDiff(dir, { a: 2 });
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ a: 2 });
    expect(existsSync(`${path}.tmp`)).toBe(false);
  });

  it('keeps the old diff.json and leaves no temp file when writing fails', async () => {
    await writeDiff(dir, { a: 1 });
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    await expect(writeDiff(dir, circular)).rejects.toThrow();
    expect(JSON.parse(await readFile(join(dir, 'diff.json'), 'utf8'))).toEqual({ a: 1 });
    expect(existsSync(join(dir, 'diff.json.tmp'))).toBe(false);
  });
});

const errorOf = (value: unknown): string => {
  const r = parseResults(typeof value === 'string' ? value : JSON.stringify(value));
  if (r.ok) throw new Error('expected an error');
  return r.error;
};

const golden = { path: 'g.jsonl' };
const okCase = (extra: object) => ({
  golden,
  cases: [{ caseId: 'a', status: 'ok', body: { retrieved: [] }, ...extra }],
});

describe('parseResults', () => {
  it('parses a valid results file and ignores extras', () => {
    const text = JSON.stringify({
      golden: { path: 'golden/cases.jsonl', sha256: 'x' },
      extra: 1,
      cases: [
        {
          caseId: 'a',
          status: 'ok',
          body: { retrieved: [{ source: 'x.md' }, { source: 'y.md', chunkId: 'y#1' }] },
        },
        { caseId: 'b', status: 'timeout', error: 'slow' },
      ],
    });
    expect(parseResults(text)).toEqual({
      ok: true,
      value: {
        goldenPath: 'golden/cases.jsonl',
        cases: [
          { id: 'a', status: 'ok', retrieved: [{ source: 'x.md' }, { source: 'y.md' }] },
          { id: 'b', status: 'error', retrieved: [] },
        ],
      },
    });
  });

  it('gives a distinct message for each malformed shape', () => {
    const messages = [
      errorOf('{not json'),
      errorOf([]),
      errorOf({ cases: [] }),
      errorOf({ golden }),
      errorOf({ golden, cases: [null] }),
      errorOf(okCase({ caseId: '' })),
      errorOf(okCase({ status: 5 })),
      errorOf(okCase({ body: { retrieved: 'x' } })),
      errorOf(okCase({ body: { retrieved: [{ source: 1 }] } })),
      errorOf({
        golden,
        cases: [
          { caseId: 'a', status: 'timeout' },
          { caseId: 'a', status: 'timeout' },
        ],
      }),
    ];
    expect(new Set(messages).size).toBe(messages.length);
    expect(messages[0]).toContain('not valid JSON');
    expect(messages[2]).toContain('golden.path');
    expect(messages[3]).toContain('cases');
    expect(messages[6]).toContain('status');
    expect(messages[7]).toContain('retrieved');
    expect(messages[9]).toContain('duplicate');
  });

  it('never throws on odd content', () => {
    for (const text of ['', 'null', '42', '"s"', '{"golden":{"path":"g"},"cases":[[]]}']) {
      expect(parseResults(text).ok).toBe(false);
    }
  });
});

describe('resolveGoldenPath', () => {
  it('keeps absolute paths and resolves relative ones', () => {
    const abs = path.resolve('/tmp/g.jsonl');
    expect(resolveGoldenPath(abs)).toBe(abs);
    expect(path.isAbsolute(resolveGoldenPath('g.jsonl'))).toBe(true);
  });
});
