import { describe, expect, it } from 'vitest';
import { scoreAll, scoreCase, type ScoreInput } from './retrieval-metrics.js';

const input = (over: Partial<ScoreInput>): ScoreInput => ({
  id: 'c',
  type: 'single-chunk',
  outcome: 'ok',
  expectedSources: ['a.md'],
  retrieved: [],
  ...over,
});

describe('scoreCase', () => {
  it('S1: expected source ranked first', () => {
    const s = scoreCase(input({ retrieved: ['a.md', 'b.md'] }));
    expect(s).toMatchObject({ status: 'scored', hit1: 1, hit3: 1, hit5: 1, rr: 1, recall: null });
  });

  it('S2: expected source ranked third', () => {
    const s = scoreCase(input({ retrieved: ['x', 'y', 'a.md'] }));
    expect(s).toMatchObject({ hit1: 0, hit3: 1, hit5: 1, rr: 1 / 3 });
  });

  it('S3: expected source missing', () => {
    const s = scoreCase(input({ retrieved: ['x', 'y'] }));
    expect(s).toMatchObject({ status: 'scored', hit1: 0, hit3: 0, hit5: 0, rr: 0 });
  });

  it('rr scans beyond the top 5 while hit@5 does not', () => {
    const s = scoreCase(input({ retrieved: ['1', '2', '3', '4', '5', '6', 'a.md'] }));
    expect(s).toMatchObject({ hit5: 0, rr: 1 / 7 });
  });

  it('matches exactly, without normalising', () => {
    expect(scoreCase(input({ retrieved: ['A.md'] })).hit5).toBe(0);
  });

  it('S4: multi-chunk recall is 0.5 with 1 of 2 found', () => {
    const s = scoreCase(
      input({ type: 'multi-chunk', expectedSources: ['a', 'b'], retrieved: ['a', 'x'] }),
    );
    expect(s.recall).toBe(0.5);
  });

  it('recall counts distinct sources and only the top 5', () => {
    const s = scoreCase(
      input({
        type: 'multi-chunk',
        expectedSources: ['a', 'b'],
        retrieved: ['a', 'a', 'x', 'y', 'z', 'b'],
      }),
    );
    expect(s.recall).toBe(0.5);
  });

  it('S5: no expected sources is skipped with no metrics', () => {
    const s = scoreCase(input({ type: 'unanswerable', expectedSources: [], retrieved: ['a'] }));
    expect(s).toMatchObject({ status: 'skipped', hit1: null, hit5: null, rr: null, recall: null });
  });

  it('S6: errored case is an error, not zeros, even with no expected sources', () => {
    expect(scoreCase(input({ outcome: 'error' }))).toMatchObject({
      status: 'error',
      hit1: null,
      rr: null,
    });
    expect(scoreCase(input({ outcome: 'error', expectedSources: [] })).status).toBe('error');
  });
});

describe('scoreAll', () => {
  const inputs: ScoreInput[] = [
    input({ id: '1', retrieved: ['a.md'] }),
    input({ id: '2', retrieved: ['x', 'y', 'a.md'] }),
    input({ id: '3', type: 'multi-chunk', expectedSources: ['a', 'b'], retrieved: ['a'] }),
    input({ id: '4', type: 'unanswerable', expectedSources: [] }),
    input({ id: '5', outcome: 'error' }),
  ];

  it('S7: overall and per-type means with counts, excluding skipped and errors', () => {
    const r = scoreAll(inputs);
    expect(r.overall).toMatchObject({
      scored: 3,
      skipped: 1,
      errors: 1,
      meanHit1: 2 / 3,
      meanHit3: 1,
      meanRecall: 0.5,
      recallCases: 1,
    });
    expect(r.overall.meanMrr).toBeCloseTo((1 + 1 / 3 + 1) / 3);
    expect(r.byType['single-chunk']).toMatchObject({
      scored: 2,
      errors: 1,
      meanHit1: 0.5,
      meanRecall: null,
      recallCases: 0,
    });
    expect(r.byType['multi-chunk']).toMatchObject({ scored: 1, meanRecall: 0.5 });
  });

  it('S7: a group with no scored cases reports null means, not 0', () => {
    const r = scoreAll(inputs);
    expect(r.byType['unanswerable']).toMatchObject({
      scored: 0,
      skipped: 1,
      meanHit1: null,
      meanHit3: null,
      meanHit5: null,
      meanMrr: null,
      meanRecall: null,
    });
  });
});
