import { describe, expect, it } from 'vitest';
import { evaluateGate, readMetrics } from './gate.js';
import type { Metrics } from './gate.js';
import type { GateConfig } from './gate-config.js';

function cfg(minimums: Record<string, number>, maxDrops: Record<string, number> = {}): GateConfig {
  return { minimums, maxDrops };
}

describe('readMetrics', () => {
  it('maps scores.json fields to metric names', () => {
    const m = readMetrics({
      retrieval: { overall: { meanHit1: 0.1, meanHit3: 0.3, meanHit12: 0.9, meanMrr: 0.5, meanRecall: 0.4 } },
      generation: { overall: { abstention: { accuracy: 0.7 }, citation: { rate: 0.8 } } },
      judge: { aggregate: { meanFaithful: 0.6 } },
    });
    expect(m).toMatchObject({
      'hit@1': 0.1,
      'hit@3': 0.3,
      'hit@12': 0.9,
      mrr: 0.5,
      abstentionAccuracy: 0.7,
      citationCorrectness: 0.8,
      faithfulness: 0.6,
    });
    expect(m).not.toHaveProperty('recall');
  });

  it('treats absent, null and non-finite values as missing and never throws', () => {
    expect(readMetrics(null).mrr).toBeNull();
    expect(readMetrics('x').faithfulness).toBeNull();
    const m = readMetrics({
      retrieval: { overall: { meanMrr: null, meanHit3: 'a' } },
      judge: { aggregate: { meanFaithful: null } },
    });
    expect(m.mrr).toBeNull();
    expect(m['hit@3']).toBeNull();
    expect(m.faithfulness).toBeNull();
  });
});

describe('evaluateGate minimums', () => {
  it('passes a value equal to its minimum', () => {
    expect(evaluateGate(cfg({ mrr: 0.5 }), { mrr: 0.5 }, undefined)).toEqual({ failures: [], notes: [] });
  });

  it('fails a value below its minimum with value and limit', () => {
    const r = evaluateGate(cfg({ mrr: 0.5, 'hit@3': 0.5 }), { mrr: 0.4, 'hit@3': 0.9 }, undefined);
    expect(r.failures).toEqual([{ kind: 'below-minimum', metric: 'mrr', value: 0.4, limit: 0.5 }]);
  });

  it('reports a missing run metric with its limit', () => {
    const r = evaluateGate(cfg({ faithfulness: 0.7 }), { faithfulness: null }, undefined);
    expect(r.failures).toEqual([{ kind: 'missing', metric: 'faithfulness', value: null, limit: 0.7 }]);
  });

  it('treats a metric absent from the map as missing', () => {
    const r = evaluateGate(cfg({ 'hit@7': 0.2 }), {}, undefined);
    expect(r.failures).toEqual([{ kind: 'missing', metric: 'hit@7', value: null, limit: 0.2 }]);
  });

  it('ignores a run metric that is not in the config', () => {
    const r = evaluateGate(cfg({ mrr: 0.5 }), { mrr: 0.6, faithfulness: null }, undefined);
    expect(r).toEqual({ failures: [], notes: [] });
  });
});

describe('evaluateGate drops', () => {
  it('passes a drop equal to the allowance', () => {
    const r = evaluateGate(cfg({}, { mrr: 0.1 }), { mrr: 0.4 }, { mrr: 0.5 });
    expect(r.failures).toEqual([]);
  });

  it('passes the 0.8 - 0.7 vs 0.1 float case', () => {
    expect(0.8 - 0.7).toBeGreaterThan(0.1);
    const r = evaluateGate(cfg({}, { mrr: 0.1 }), { mrr: 0.7 }, { mrr: 0.8 });
    expect(r.failures).toEqual([]);
  });

  it('fails a drop above the allowance with baseline, value, drop and limit', () => {
    const r = evaluateGate(cfg({}, { mrr: 0.1 }), { mrr: 0.6 }, { mrr: 0.8 });
    expect(r.failures).toHaveLength(1);
    const f = r.failures[0];
    expect(f).toMatchObject({ kind: 'drop-exceeded', metric: 'mrr', value: 0.6, limit: 0.1, baseline: 0.8 });
    expect(f?.kind === 'drop-exceeded' ? f.drop : NaN).toBeCloseTo(0.2, 9);
  });

  it('passes an improvement', () => {
    expect(evaluateGate(cfg({}, { mrr: 0 }), { mrr: 0.9 }, { mrr: 0.5 }).failures).toEqual([]);
  });

  it('notes a baseline-only gap and does not fail', () => {
    const r = evaluateGate(cfg({}, { faithfulness: 0.1 }), { faithfulness: 0.5 }, { faithfulness: null });
    expect(r.failures).toEqual([]);
    expect(r.notes).toEqual([{ kind: 'baseline-not-evaluable', metric: 'faithfulness' }]);
  });

  it('skips drop checks without a baseline and notes it, still checking minimums', () => {
    const r = evaluateGate(cfg({ mrr: 0.5 }, { mrr: 0.1 }), { mrr: 0.4 }, undefined);
    expect(r.notes).toEqual([{ kind: 'drop-checks-skipped' }]);
    expect(r.failures).toEqual([{ kind: 'below-minimum', metric: 'mrr', value: 0.4, limit: 0.5 }]);
  });

  it('adds no skip note when no drops are configured', () => {
    expect(evaluateGate(cfg({ mrr: 0.1 }), { mrr: 0.4 }, undefined).notes).toEqual([]);
  });

  it('requires a metric listed only under maxDrops when a baseline is given', () => {
    const r = evaluateGate(cfg({}, { faithfulness: 0.1 }), { faithfulness: null }, { faithfulness: 0.5 });
    expect(r.failures).toEqual([{ kind: 'missing', metric: 'faithfulness', value: null, limit: 0.1 }]);
  });

  it('reports a metric missing in both maps once', () => {
    const r = evaluateGate(cfg({ faithfulness: 0.7 }, { faithfulness: 0.1 }), {}, { faithfulness: 0.9 });
    expect(r.failures).toEqual([{ kind: 'missing', metric: 'faithfulness', value: null, limit: 0.7 }]);
  });
});

describe('evaluateGate mix', () => {
  it('collects every failure in a stable order', () => {
    const run: Metrics = { mrr: 0.3, 'hit@3': 0.2, abstentionAccuracy: 0.5, faithfulness: null };
    const baseline: Metrics = { mrr: 0.9, abstentionAccuracy: 0.9 };
    const config = cfg(
      { mrr: 0.5, 'hit@3': 0.6, faithfulness: 0.7, abstentionAccuracy: 0.4 },
      { abstentionAccuracy: 0.1, mrr: 0.1 },
    );
    const r = evaluateGate(config, run, baseline);
    expect(r.failures.map((f) => f.kind + ':' + f.metric)).toEqual([
      'missing:faithfulness',
      'below-minimum:hit@3',
      'below-minimum:mrr',
      'drop-exceeded:abstentionAccuracy',
      'drop-exceeded:mrr',
    ]);
    expect(evaluateGate(config, run, baseline)).toEqual(r);
  });
});
