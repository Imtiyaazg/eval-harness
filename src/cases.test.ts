import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parseCases } from './cases.js';

const fixture = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../test/fixtures/${name}`, import.meta.url)), 'utf8');

const linesOf = (errors: { line: number }[]): number[] => errors.map((e) => e.line);

describe('parseCases', () => {
  test('S1: a valid file yields no errors and the expected count per type', () => {
    const { cases, errors } = parseCases(fixture('valid.jsonl'));
    const countOf = (type: string): number => cases.filter((c) => c.type === type).length;

    expect(errors).toEqual([]);
    expect(cases).toHaveLength(4);
    expect(countOf('single-chunk')).toBe(1);
    expect(countOf('multi-chunk')).toBe(1);
    expect(countOf('unanswerable')).toBe(1);
    expect(countOf('ambiguous')).toBe(1);
  });

  test('S2: a duplicate id is reported at the later line and names the id and the first line', () => {
    const { errors } = parseCases(fixture('duplicate-id.jsonl'));

    expect(linesOf(errors)).toEqual([3]);
    expect(errors[0].message).toContain('"d-01"');
    expect(errors[0].message).toMatch(/first seen on line 1\b/);
  });

  test('S3: an unanswerable case with expected sources is rejected', () => {
    const { errors } = parseCases(fixture('unanswerable-with-sources.jsonl'));

    expect(linesOf(errors)).toEqual([2]);
    expect(errors[0].message).toContain('expectedSources');
  });

  test('S4: invalid JSON is reported with its physical line number, counting blank lines', () => {
    const { errors } = parseCases(fixture('invalid-json.jsonl'));

    expect(linesOf(errors)).toEqual([3]);
  });

  test('S7: blank and whitespace-only lines are ignored and the file passes', () => {
    const { cases, errors } = parseCases(fixture('blank-lines.jsonl'));

    expect(errors).toEqual([]);
    expect(cases.map((c) => c.id)).toEqual(['b-01', 'b-02', 'b-03']);
  });

  test('S8: abstain and source rules reject bad cases and accept an ambiguous case with no sources', () => {
    const { errors } = parseCases(fixture('abstain-rules.jsonl'));

    expect(linesOf(errors)).toEqual([1, 2]);
    expect(errors[0].message).toContain('referenceAnswer');
    expect(errors[1].message).toContain('expectedSources');
  });

  test('S9: every error is reported, one per problem, in line order', () => {
    const { errors } = parseCases(fixture('multiple-errors.jsonl'));

    expect(linesOf(errors)).toEqual([2, 3, 4, 5]);
  });

  test('S10: non-object lines and bad field types are reported and name the offending field', () => {
    const { errors } = parseCases(fixture('field-types.jsonl'));
    const messageAt = (line: number): string =>
      errors.find((e) => e.line === line)?.message ?? '';

    expect(linesOf(errors)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(messageAt(2)).toContain('question');
    expect(messageAt(3)).toContain('expectedSources');
    expect(messageAt(4)).toContain('shouldAbstain');
    expect(messageAt(5)).toContain('type');
    expect(messageAt(6)).toContain('referenceAnswer');
    expect(messageAt(7)).toContain('mustMention');
    expect(messageAt(8)).toContain('expectedSources');
  });

  test('an empty file yields the no-cases error', () => {
    const { cases, errors } = parseCases(fixture('empty.jsonl'));

    expect(cases).toEqual([]);
    expect(errors.map((e) => e.message)).toEqual(['file contains no cases']);
  });

  test('a blank-only file yields the no-cases error', () => {
    const { cases, errors } = parseCases('\n   \n\n');

    expect(cases).toEqual([]);
    expect(errors.map((e) => e.message)).toEqual(['file contains no cases']);
  });
});
