import { describe, expect, it } from 'vitest';
import type { CaseType, GoldenCase } from './cases.js';
import type { CaseEntry } from './runner.js';
import { chunkMatchesSource, scoreRun, type ResultsInput } from './score.js';

const gc = (id: string, over: Partial<GoldenCase> = {}): GoldenCase => ({
  id,
  type: 'single-chunk' as CaseType,
  question: 'q',
  expectedSources: ['a.md'],
  referenceAnswer: null,
  mustMention: [],
  shouldAbstain: false,
  ...over,
});

const ok = (caseId: string, body: unknown): CaseEntry => ({
  caseId,
  status: 'ok',
  httpStatus: 200,
  body,
  latencyMs: 1,
});

const chunks = (...ids: string[]) => ids.map((chunkId) => ({ chunkId }));

const body = (over: Record<string, unknown> = {}) => ({
  answer: 'an answer',
  abstained: false,
  citations: chunks('a.md#1'),
  retrieved: chunks('a.md#1'),
  ...over,
});

const run = (cases: CaseEntry[]): ResultsInput => ({
  runId: 'r1',
  golden: { path: 'g.jsonl', sha256: 'abc' },
  cases,
});

describe('chunkMatchesSource', () => {
  it('matches exact or the text before the first #', () => {
    expect(chunkMatchesSource('a.md', 'a.md')).toBe(true);
    expect(chunkMatchesSource('a.md#3', 'a.md')).toBe(true);
    expect(chunkMatchesSource('a.md#3#4', 'a.md')).toBe(true);
    expect(chunkMatchesSource('a.md#3', 'a.md#3')).toBe(true);
    expect(chunkMatchesSource('b.md#3', 'a.md')).toBe(false);
    expect(chunkMatchesSource('a.mdx', 'a.md')).toBe(false);
  });
});

describe('scoreRun', () => {
  it('S1: answer to a should-abstain case is a false answer', () => {
    const doc = scoreRun(run([ok('c1', body())]), [
      gc('c1', { type: 'unanswerable', shouldAbstain: true, expectedSources: [] }),
    ]);
    const g = doc.generation;
    expect(g.cases[0]?.abstention?.correct).toBe(false);
    expect(g.overall.abstention.falseAnswers).toEqual({ count: 1, rate: 1, caseIds: ['c1'] });
    expect(g.overall.abstention.accuracy).toBe(0);
    expect(g.byType.unanswerable.abstention.falseAnswers.caseIds).toEqual(['c1']);
    expect(g.overall.abstention.falseAbstentions.count).toBe(0);
  });

  it('S2: abstention on an answerable case is a false abstention only', () => {
    const doc = scoreRun(run([ok('c1', body({ abstained: true }))]), [gc('c1')]);
    const a = doc.generation.overall.abstention;
    expect(a.falseAbstentions).toEqual({ count: 1, rate: 1, caseIds: ['c1'] });
    expect(a.falseAnswers.count).toBe(0);
    expect(a.correct).toBe(0);
    expect(a.accuracy).toBe(0);
  });

  it('S3: citation to a chunk not retrieved fails and names the chunk', () => {
    const doc = scoreRun(run([ok('c1', body({ citations: chunks('a.md#1', 'a.md#9') }))]), [gc('c1')]);
    expect(doc.generation.cases[0]?.citation).toEqual({
      passed: false,
      missingChunkIds: ['a.md#9'],
      noExpectedSource: false,
    });
    expect(doc.generation.overall.citation).toEqual({ checked: 1, passed: 0, rate: 0 });
  });

  it('S4: partial mentions score a fraction, case-insensitively', () => {
    const doc = scoreRun(run([ok('c1', body({ answer: 'press ctrl-c to stop' }))]), [
      gc('c1', { mustMention: ['Ctrl-C', 'pnpm dev'] }),
    ]);
    expect(doc.generation.cases[0]?.mentions?.score).toBe(0.5);
    expect(doc.generation.overall.mentions).toEqual({ applicable: 1, mean: 0.5 });
  });

  it('S4: mentions are plain substrings, never regexes; empty string is satisfied', () => {
    const doc = scoreRun(run([ok('c1', body({ answer: 'cost is a+b (approx)' }))]), [
      gc('c1', { mustMention: ['a+b (', '.*', ''] }),
    ]);
    expect(doc.generation.cases[0]?.mentions?.score).toBeCloseTo(2 / 3);
  });

  it('S5: abstained responses skip citation and mention checks', () => {
    const doc = scoreRun(run([ok('c1', body({ abstained: true, citations: 'junk', retrieved: null }))]), [
      gc('c1', { type: 'unanswerable', shouldAbstain: true, expectedSources: [], mustMention: ['x'] }),
    ]);
    const c = doc.generation.cases[0];
    expect(c?.scored).toBe(true);
    expect(c?.citation).toBeUndefined();
    expect(c?.mentions).toBeUndefined();
    const o = doc.generation.overall;
    expect(o.citation).toEqual({ checked: 0, passed: 0, rate: null });
    expect(o.mentions).toEqual({ applicable: 0, mean: null });
    expect(o.abstention.accuracy).toBe(1);
  });

  it('S6: an answerable case must cite an expected source', () => {
    const bad = body({ citations: chunks('b.md#1'), retrieved: chunks('b.md#1') });
    const good = body({ citations: chunks('operations.md#3'), retrieved: chunks('operations.md#3') });
    const cases = [
      gc('bad', { expectedSources: ['operations.md'] }),
      gc('good', { expectedSources: ['operations.md'] }),
    ];
    const doc = scoreRun(run([ok('bad', bad), ok('good', good)]), cases);
    expect(doc.generation.cases[0]?.citation).toEqual({
      passed: false,
      missingChunkIds: [],
      noExpectedSource: true,
    });
    expect(doc.generation.cases[1]?.citation?.passed).toBe(true);
  });

  it('S6: no citations fails when sources are expected, passes vacuously otherwise', () => {
    const empty = body({ citations: [] });
    const doc = scoreRun(run([ok('c1', empty), ok('c2', empty), ok('c3', empty)]), [
      gc('c1'),
      gc('c2', { type: 'ambiguous', expectedSources: [] }),
      gc('c3', { type: 'unanswerable', shouldAbstain: true, expectedSources: [] }),
    ]);
    expect(doc.generation.cases.map((c) => c.citation?.passed)).toEqual([false, true, true]);
  });

  it('S7: failed calls are unscored and listed with reasons', () => {
    const timeout: CaseEntry = {
      caseId: 'c1',
      status: 'timeout',
      httpStatus: null,
      latencyMs: 1,
      error: 'x',
    };
    const doc = scoreRun(run([timeout, ok('c2', body())]), [gc('c1', { type: 'multi-chunk' }), gc('c2')]);
    const g = doc.generation;
    expect(g.overall.scored).toBe(1);
    expect(g.overall.unscored).toBe(1);
    expect(g.unscored.count).toBe(1);
    expect(g.unscored.byType['multi-chunk']).toBe(1);
    expect(g.unscored.cases).toEqual([{ caseId: 'c1', type: 'multi-chunk', reason: 'status_timeout' }]);
    expect(g.byType['multi-chunk'].unscored).toBe(1);
    expect(g.byType['multi-chunk'].abstention.accuracy).toBeNull();
  });

  it('S8: bodies lacking a boolean abstained are unscored without crashing', () => {
    const bodies: unknown[] = [undefined, null, 'str', [], { answer: 'x' }, body({ abstained: 'no' })];
    const entries = bodies.map((b, i) => ok(`c${i}`, b));
    const doc = scoreRun(
      run(entries),
      entries.map((e) => gc(e.caseId)),
    );
    expect(doc.generation.overall.scored).toBe(0);
    expect(doc.generation.unscored.count).toBe(6);
    expect(doc.generation.unscored.cases.every((c) => c.reason.length > 0)).toBe(true);
  });

  it('S8: malformed chunk entries or answer on an answered case are unscored', () => {
    const entries = [
      ok('c1', body({ citations: [{ id: 'x' }] })),
      ok('c2', body({ retrieved: 'nope' })),
      ok('c3', body({ answer: 5 })),
    ];
    const doc = scoreRun(
      run(entries),
      entries.map((e) => gc(e.caseId)),
    );
    expect(doc.generation.unscored.cases.map((c) => c.reason)).toEqual([
      'invalid_chunk_shape',
      'invalid_chunk_shape',
      'answer_not_string',
    ]);
  });

  it('S9: overall and per-type figures agree with the per-case section', () => {
    const entries = [
      ok('s1', body()),
      ok('s2', body({ abstained: true })),
      ok('u1', body({ abstained: true })),
      ok('u2', body({ citations: chunks('z.md#1') })),
    ];
    const cases = [
      gc('s1', { mustMention: ['answer'] }),
      gc('s2'),
      gc('u1', { type: 'unanswerable', shouldAbstain: true, expectedSources: [] }),
      gc('u2', { type: 'unanswerable', shouldAbstain: true, expectedSources: [] }),
    ];
    const doc = scoreRun(run(entries), cases);
    const g = doc.generation;
    expect(doc.runId).toBe('r1');
    expect(doc.golden).toEqual({ path: 'g.jsonl', sha256: 'abc' });
    expect(g.cases).toHaveLength(4);
    expect(g.overall.scored).toBe(4);
    expect(g.overall.abstention.correct).toBe(2);
    expect(g.overall.abstention.accuracy).toBe(0.5);
    expect(g.overall.abstention.shouldAbstain).toBe(2);
    expect(g.overall.abstention.shouldAnswer).toBe(2);
    expect(g.overall.abstention.falseAnswers.rate).toBe(0.5);
    expect(g.overall.abstention.falseAbstentions.rate).toBe(0.5);
    expect(g.overall.mentions).toEqual({ applicable: 1, mean: 1 });
    expect(g.overall.citation).toEqual({ checked: 2, passed: 1, rate: 0.5 });
    expect(g.byType['single-chunk'].scored).toBe(2);
    expect(g.byType.unanswerable.scored).toBe(2);
    expect(g.byType.unanswerable.abstention.accuracy).toBe(0.5);
    expect(Object.keys(g.byType)).toEqual(['single-chunk', 'multi-chunk', 'unanswerable', 'ambiguous']);
    expect(g.byType.ambiguous).toMatchObject({ scored: 0, unscored: 0 });
    expect(g.byType.ambiguous.abstention.accuracy).toBeNull();
  });

  it('S11: rates with nothing to measure are null, not 0 or NaN', () => {
    const doc = scoreRun(run([ok('c1', body())]), [gc('c1')]);
    const a = doc.generation.overall.abstention;
    expect(a.shouldAbstain).toBe(0);
    expect(a.falseAnswers).toEqual({ count: 0, rate: null, caseIds: [] });
    expect(a.accuracy).toBe(1);
    expect(doc.generation.overall.mentions.mean).toBeNull();
    const empty = scoreRun(run([]), []);
    expect(empty.generation.overall.abstention.accuracy).toBeNull();
    expect(empty.generation.overall.citation.rate).toBeNull();
  });
});
