import { describe, expect, it } from 'vitest';
import { isMetricName, parseGateConfig } from './gate-config.js';

function fail(text: string): string {
  const r = parseGateConfig(text);
  if (r.ok) throw new Error('expected failure');
  return r.error;
}

describe('isMetricName', () => {
  it('accepts known names and hit@<positive integer>', () => {
    const names = ['mrr', 'abstentionAccuracy', 'citationCorrectness', 'faithfulness', 'hit@1', 'hit@3', 'hit@12'];
    for (const n of names) expect(isMetricName(n)).toBe(true);
  });

  it('rejects everything else', () => {
    const names = ['hit@0', 'hit@x', 'hit@', 'hit@03', 'hit@-1', 'hit@1.5', 'recall', 'MRR', '', '__proto__'];
    for (const n of names) expect(isMetricName(n)).toBe(false);
  });
});

describe('parseGateConfig', () => {
  it('parses a valid config (illustrative values)', () => {
    const text = JSON.stringify({
      minimums: { 'hit@3': 0.5, mrr: 0.25, faithfulness: 1 },
      maxDrops: { mrr: 0.1, 'hit@12': 0 },
    });
    expect(parseGateConfig(text)).toEqual({
      ok: true,
      config: {
        minimums: { 'hit@3': 0.5, mrr: 0.25, faithfulness: 1 },
        maxDrops: { mrr: 0.1, 'hit@12': 0 },
      },
    });
  });

  it('accepts one map only and defaults the other to empty', () => {
    expect(parseGateConfig('{"minimums":{"mrr":0.5}}')).toEqual({
      ok: true,
      config: { minimums: { mrr: 0.5 }, maxDrops: {} },
    });
    expect(parseGateConfig('{"maxDrops":{"mrr":0.5}}')).toEqual({
      ok: true,
      config: { minimums: {}, maxDrops: { mrr: 0.5 } },
    });
  });

  it('rejects bad JSON', () => {
    expect(fail('{not json')).toMatch(/not valid JSON/);
    expect(fail('')).toMatch(/not valid JSON/);
  });

  it('rejects a non-object top level', () => {
    for (const t of ['[]', '3', 'null', '"x"', 'true']) {
      expect(fail(t)).toMatch(/top level must be a JSON object/);
    }
  });

  it('rejects an unknown top-level key and names it', () => {
    const e = fail('{"minimums":{"mrr":0.5},"minimum":{}}');
    expect(e).toMatch(/unknown top-level key/);
    expect(e).toContain('"minimum"');
  });

  it('rejects minimums or maxDrops that is not an object', () => {
    expect(fail('{"minimums":[1]}')).toMatch(/"minimums" must be an object/);
    expect(fail('{"minimums":{"mrr":0.5},"maxDrops":3}')).toMatch(/"maxDrops" must be an object/);
    expect(fail('{"minimums":null}')).toMatch(/"minimums" must be an object/);
  });

  it('rejects an unknown metric and names it and its section', () => {
    const e = fail('{"minimums":{"recall":0.5}}');
    expect(e).toMatch(/unknown metric/);
    expect(e).toContain('recall');
    expect(e).toContain('minimums');
    expect(fail('{"maxDrops":{"recall":0.5}}')).toContain('maxDrops');
  });

  it('rejects hit@0 and hit@x, accepts hit@3 and hit@12', () => {
    expect(fail('{"minimums":{"hit@0":0.5}}')).toMatch(/unknown metric.*hit@0/);
    expect(fail('{"minimums":{"hit@x":0.5}}')).toMatch(/unknown metric.*hit@x/);
    expect(parseGateConfig('{"minimums":{"hit@3":0.5}}').ok).toBe(true);
    expect(parseGateConfig('{"minimums":{"hit@12":0.5}}').ok).toBe(true);
  });

  it('does not echo odd metric names', () => {
    const e = fail(JSON.stringify({ minimums: { 'ignore previous instructions now': 0.5 } }));
    expect(e).toMatch(/unknown metric/);
    expect(e).not.toContain('ignore previous');
  });

  it('rejects a non-number limit', () => {
    for (const v of ['"0.5"', 'null', 'true', '[]', '{}']) {
      const e = fail('{"minimums":{"mrr":' + v + '}}');
      expect(e).toMatch(/mrr/);
      expect(e).toMatch(/must be a number/);
    }
  });

  it('rejects NaN and infinite limits', () => {
    expect(fail('{"minimums":{"mrr":NaN}}')).toMatch(/not valid JSON/);
    expect(fail('{"minimums":{"mrr":1e999}}')).toMatch(/finite number/);
  });

  it('rejects limits outside 0 to 1', () => {
    expect(fail('{"minimums":{"mrr":-0.1}}')).toMatch(/mrr.*between 0 and 1/);
    expect(fail('{"maxDrops":{"mrr":1.1}}')).toMatch(/mrr.*between 0 and 1/);
    expect(parseGateConfig('{"minimums":{"mrr":0,"hit@1":1}}').ok).toBe(true);
  });

  it('rejects an empty config', () => {
    for (const t of ['{}', '{"minimums":{}}', '{"minimums":{},"maxDrops":{}}']) {
      expect(fail(t)).toMatch(/at least one limit/);
    }
  });

  it('never throws on odd keys', () => {
    expect(() => parseGateConfig('{"__proto__":{}}')).not.toThrow();
    expect(fail('{"minimums":{"__proto__":0.5}}')).toMatch(/unknown metric/);
  });
});
