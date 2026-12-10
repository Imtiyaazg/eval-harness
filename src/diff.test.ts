import { describe, expect, it } from 'vitest';
import { diffScores, isPassing, parseScores, type ParsedScores, type ScoreCaseView } from './diff.js';

const pass = (caseId: string, type = 'factual'): ScoreCaseView => ({
  caseId,
  type,
  scored: true,
  abstention: { correct: true },
});
const fail = (caseId: string, type = 'factual'): ScoreCaseView => ({
  caseId,
  type,
  scored: true,
  abstention: { correct: false },
});
const unscored = (caseId: string, reason: string): ScoreCaseView => ({
  caseId,
  type: 'factual',
  scored: false,
  unscoredReason: reason,
});

function scores(cases: ScoreCaseView[], over: Partial<ParsedScores> = {}): ParsedScores {
  const mk = () => ({
    retrieval: { meanHit1: 0.5, meanHit3: 0.6, meanHit5: 0.7, meanMrr: 0.55, meanRecall: 0.4 },
    generation: { abstentionAccuracy: 0.9, citationRate: 0.8, meanMention: 0.7 },
  });
  return { runId: 'r', sha256: 'h', cases, overall: mk(), byType: { factual: mk() }, ...over };
}

const diff = (a: ParsedScores, b: ParsedScores, forced = false) =>
  diffScores({ scores: a, dir: 'a' }, { scores: b, dir: 'b' }, { forced });

describe('isPassing', () => {
  it('passes a scored case with correct abstention and no other checks', () => {
    expect(isPassing(pass('a'))).toBe(true);
  });
  it('fails unscored, wrong abstention, missing abstention', () => {
    expect(isPassing(unscored('a', 'x'))).toBe(false);
    expect(isPassing(fail('a'))).toBe(false);
    expect(isPassing({ caseId: 'a', type: 't', scored: true })).toBe(false);
  });
  it('applies citation and mention checks only when present', () => {
    expect(isPassing({ ...pass('a'), citation: { passed: true } })).toBe(true);
    expect(isPassing({ ...pass('a'), citation: { passed: false } })).toBe(false);
    expect(isPassing({ ...pass('a'), mentions: { score: 1 } })).toBe(true);
    expect(isPassing({ ...pass('a'), mentions: { score: 0.5 } })).toBe(false);
  });
});

describe('diffScores classification', () => {
  it('S1 regression, S2 improvement, unchanged', () => {
    const d = diff(
      scores([pass('c1'), fail('c2'), pass('c3'), fail('c4')]),
      scores([fail('c1'), pass('c2'), pass('c3'), fail('c4')]),
    );
    expect(d.regressions).toEqual([{ caseId: 'c1', type: 'factual' }]);
    expect(d.improvements).toEqual([{ caseId: 'c2', type: 'factual' }]);
    expect(d.counts).toMatchObject({ regressions: 1, improvements: 1, unchanged: 2 });
  });

  it('S5 reports cases in only one run separately', () => {
    const d = diff(scores([pass('c3'), pass('x')]), scores([pass('c4'), pass('x')]));
    expect(d.onlyInBaseline).toEqual([{ caseId: 'c3', type: 'factual' }]);
    expect(d.onlyInNew).toEqual([{ caseId: 'c4', type: 'factual' }]);
    expect(d.counts).toMatchObject({ regressions: 0, improvements: 0, unchanged: 1 });
  });

  it('S7 unscored is not comparable, with reasons', () => {
    const d = diff(
      scores([pass('c5'), unscored('c6', 'old')]),
      scores([unscored('c5', 'status_error'), unscored('c6', 'new')]),
    );
    expect(d.regressions).toEqual([]);
    expect(d.notComparable).toEqual([
      { caseId: 'c5', type: 'factual', baselineReason: null, newReason: 'status_error' },
      { caseId: 'c6', type: 'factual', baselineReason: 'old', newReason: 'new' },
    ]);
    expect(d.counts.notComparable).toBe(2);
  });

  it('sorts case arrays by caseId', () => {
    const d = diff(
      scores([pass('b'), pass('a'), pass('c')]),
      scores([fail('c'), fail('a'), fail('b')]),
    );
    expect(d.regressions.map((c) => c.caseId)).toEqual(['a', 'b', 'c']);
  });
});

describe('diffScores deltas', () => {
  it('S4 identical input gives zero deltas and no changes', () => {
    const s = scores([pass('a'), fail('b')]);
    const d = diff(s, s);
    expect(d.regressions).toEqual([]);
    expect(d.improvements).toEqual([]);
    expect(d.counts.unchanged).toBe(2);
    const groups = [d.deltas.overall, ...Object.values(d.deltas.byType)];
    expect(groups.length).toBe(2);
    for (const g of groups) {
      for (const v of [...Object.values(g.retrieval), ...Object.values(g.generation)]) {
        expect(Object.is(v, 0)).toBe(true);
      }
    }
  });

  it('S6 computes new - baseline overall and per type', () => {
    const a = scores([]);
    const b = scores([]);
    b.overall.retrieval.meanMrr = 0.75;
    b.byType = {
      factual: { ...b.overall, generation: { ...b.overall.generation, citationRate: 0.5 } },
    };
    const d = diff(a, b);
    expect(d.deltas.overall.retrieval.meanMrr).toBeCloseTo(0.2);
    expect(d.deltas.byType.factual?.generation.citationRate).toBeCloseTo(-0.3);
  });

  it('gives null when either side is null, never 0', () => {
    const a = scores([]);
    const b = scores([]);
    a.overall.generation.meanMention = null;
    b.overall.retrieval.meanHit1 = null;
    const d = diff(a, b);
    expect(d.deltas.overall.generation.meanMention).toBeNull();
    expect(d.deltas.overall.retrieval.meanHit1).toBeNull();
  });

  it('uses the union of types; a missing side gives all-null deltas', () => {
    const g = scores([]).overall;
    const d = diff(
      scores([], { byType: { factual: g, onlyA: g } }),
      scores([], { byType: { factual: g, onlyB: g } }),
    );
    expect(Object.keys(d.deltas.byType)).toEqual(['factual', 'onlyA', 'onlyB']);
    for (const t of ['onlyA', 'onlyB']) {
      const x = d.deltas.byType[t];
      if (!x) throw new Error('missing group');
      const vals = [...Object.values(x.retrieval), ...Object.values(x.generation)];
      expect(vals.every((v) => v === null)).toBe(true);
    }
  });

  it('normalises -0 to 0', () => {
    const a = scores([]);
    const b = scores([]);
    a.overall.retrieval.meanHit1 = 0;
    b.overall.retrieval.meanHit1 = -0;
    expect(Object.is(diff(a, b).deltas.overall.retrieval.meanHit1, 0)).toBe(true);
  });

  it('records forced, run ids, dirs and hashes', () => {
    const d = diff(
      scores([], { runId: 'r1', sha256: 'h1' }),
      scores([], { runId: 'r2', sha256: 'h2' }),
      true,
    );
    expect(d.forced).toBe(true);
    expect(d.baseline).toEqual({ runId: 'r1', dir: 'a', sha256: 'h1' });
    expect(d.new).toEqual({ runId: 'r2', dir: 'b', sha256: 'h2' });
  });
});

describe('parseScores', () => {
  const group = {
    abstention: { accuracy: 0.5 },
    citation: { rate: null },
    mentions: { mean: 1 },
  };
  const valid = {
    runId: 'r1',
    golden: { path: 'g.json', sha256: 'abc' },
    generation: {
      overall: group,
      byType: { factual: group },
      cases: [{ caseId: 'a', type: 'factual', scored: true, abstention: { correct: true } }],
    },
    retrieval: { overall: { meanHit1: 1, meanMrr: 0.5 }, byType: { other: { meanHit3: 0.2 } } },
  };

  it('parses the needed subset', () => {
    const r = parseScores(valid);
    if (!r.ok) throw new Error(r.error);
    expect(r.scores.runId).toBe('r1');
    expect(r.scores.sha256).toBe('abc');
    expect(r.scores.overall.generation).toEqual({
      abstentionAccuracy: 0.5,
      citationRate: null,
      meanMention: 1,
    });
    expect(r.scores.overall.retrieval.meanHit1).toBe(1);
    expect(r.scores.overall.retrieval.meanHit5).toBeNull();
    expect(Object.keys(r.scores.byType).sort()).toEqual(['factual', 'other']);
  });

  it('tolerates a missing retrieval block and a non-string runId', () => {
    const r = parseScores({ ...valid, runId: 5, retrieval: undefined });
    if (!r.ok) throw new Error(r.error);
    expect(r.scores.runId).toBe('');
    expect(r.scores.overall.retrieval.meanMrr).toBeNull();
  });

  it('rejects invalid shapes', () => {
    const bad: unknown[] = [
      null,
      [],
      'x',
      {},
      { ...valid, golden: { path: 'g' } },
      { ...valid, golden: { sha256: 1 } },
      { ...valid, generation: {} },
      { ...valid, generation: { cases: 'no' } },
      { ...valid, generation: { cases: [null] } },
      { ...valid, generation: { cases: [{ caseId: 'a', type: 'f' }] } },
      { ...valid, generation: { cases: [{ caseId: 1, type: 'f', scored: true }] } },
    ];
    for (const b of bad) {
      const r = parseScores(b);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).not.toBe('');
    }
  });

  it('rejects duplicate case ids', () => {
    const c = { caseId: 'a', type: 'factual', scored: true };
    const r = parseScores({ ...valid, generation: { cases: [c, c] } });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain('duplicate');
  });

  it('treats a malformed present sub-result as failing', () => {
    const r = parseScores({
      ...valid,
      generation: {
        cases: [
          { caseId: 'a', type: 'f', scored: true, abstention: { correct: true }, citation: 'bad' },
        ],
      },
    });
    if (!r.ok) throw new Error(r.error);
    const c = r.scores.cases[0];
    if (!c) throw new Error('no case');
    expect(isPassing(c)).toBe(false);
  });
});
