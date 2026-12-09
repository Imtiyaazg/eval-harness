import { describe, expect, test } from 'vitest';
import { parseCases } from './cases.js';

const row = (extra: Record<string, unknown>): string =>
  JSON.stringify({
    id: 'c-01',
    question: 'Q?',
    expectedSources: ['a.md#1'],
    referenceAnswer: 'A.',
    shouldAbstain: false,
    ...extra,
  });

describe('parseCases category mapping and type rules (S6 support, Q1/Q2)', () => {
  test.each([
    ['single-doc', 'single-chunk'],
    ['multi-doc', 'multi-chunk'],
    ['tricky', 'ambiguous'],
  ])('category %s maps to type %s and mustMention defaults to []', (category, type) => {
    const { cases, errors } = parseCases(row({ category }));

    expect(errors).toEqual([]);
    expect(cases).toHaveLength(1);
    expect(cases[0].type).toBe(type);
    expect(cases[0].mustMention).toEqual([]);
  });

  test('category unanswerable maps to unanswerable', () => {
    const { cases, errors } = parseCases(
      row({ category: 'unanswerable', expectedSources: [], referenceAnswer: null, shouldAbstain: true }),
    );

    expect(errors).toEqual([]);
    expect(cases[0].type).toBe('unanswerable');
  });

  test('type and category that agree are accepted', () => {
    const { errors } = parseCases(row({ type: 'single-chunk', category: 'single-doc' }));

    expect(errors).toEqual([]);
  });

  test('type and category that disagree are rejected at that line', () => {
    const { cases, errors } = parseCases(row({ type: 'single-chunk', category: 'multi-doc' }));

    expect(cases).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0].line).toBe(1);
  });

  test('a case with neither type nor category names type', () => {
    const { errors } = parseCases(row({}));

    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain('type');
  });

  test('an unanswerable case with shouldAbstain false is rejected', () => {
    const { errors } = parseCases(row({ type: 'unanswerable' }));

    expect(errors.map((e) => e.line)).toEqual([1]);
    expect(errors[0].message).toContain('shouldAbstain');
  });

  test('CRLF line endings and a leading BOM are tolerated', () => {
    const text = `\uFEFF${row({ type: 'single-chunk' })}\r\n${row({ id: 'c-02', type: 'single-chunk' })}\r\n`;
    const { cases, errors } = parseCases(text);

    expect(errors).toEqual([]);
    expect(cases.map((c) => c.id)).toEqual(['c-01', 'c-02']);
  });

  test('unknown extra fields are ignored', () => {
    const { errors } = parseCases(row({ type: 'single-chunk', note: 'extra' }));

    expect(errors).toEqual([]);
  });
});
