import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseResults, resolveGoldenPath } from './results.js';

const errorOf = (value: unknown): string => {
  const r = parseResults(typeof value === 'string' ? value : JSON.stringify(value));
  if (r.ok) throw new Error('expected an error');
  return r.error;
};

const ok = (extra: object) => ({ goldenPath: 'g.jsonl', cases: [{ id: 'a', status: 'ok', retrieved: [], ...extra }] });

describe('parseResults', () => {
  it('parses a valid results file and ignores extras', () => {
    const text = JSON.stringify({
      goldenPath: 'golden/cases.jsonl',
      extra: 1,
      cases: [
        { id: 'a', status: 'ok', retrieved: [{ source: 'x.md' }, { source: 'y.md', score: 1 }] },
        { id: 'b', status: 'error', retrieved: 'ignored' },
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
      errorOf({ goldenPath: 'g' }),
      errorOf({ goldenPath: 'g', cases: [null] }),
      errorOf(ok({ id: '' })),
      errorOf(ok({ status: 'maybe' })),
      errorOf(ok({ retrieved: 'x' })),
      errorOf(ok({ retrieved: [{ source: 1 }] })),
      errorOf({
        goldenPath: 'g',
        cases: [
          { id: 'a', status: 'error' },
          { id: 'a', status: 'error' },
        ],
      }),
    ];
    expect(new Set(messages).size).toBe(messages.length);
    expect(messages[0]).toContain('not valid JSON');
    expect(messages[2]).toContain('goldenPath');
    expect(messages[3]).toContain('cases');
    expect(messages[6]).toContain('status');
    expect(messages[7]).toContain('retrieved');
    expect(messages[9]).toContain('duplicate');
  });

  it('never throws on odd content', () => {
    for (const text of ['', 'null', '42', '"s"', '{"goldenPath":"g","cases":[[]]}']) {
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
