import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { CASE_TYPES, parseCases } from './cases.js';
import { parseResults } from './results.js';

const fixture = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`../test/fixtures/score/${name}`, import.meta.url)), 'utf8');

const repoPath = (p: string): string => fileURLToPath(new URL(`../${p}`, import.meta.url));

describe('score fixtures', () => {
  test('the valid golden file parses with no errors and covers every case type', () => {
    const { cases, errors } = parseCases(fixture('golden.jsonl'));

    expect(errors).toEqual([]);
    expect(new Set(cases.map((c) => c.type))).toEqual(new Set(CASE_TYPES));
  });

  test('the valid run loads through the results reader and its case ids exist in the golden file', () => {
    const goldenIds = parseCases(fixture('golden.jsonl')).cases.map((c) => c.id);
    const parsed = parseResults(fixture('run/results.json'));
    if (!parsed.ok) throw new Error(parsed.error);

    expect(existsSync(repoPath(parsed.value.goldenPath))).toBe(true);
    expect(parsed.value.cases.filter((c) => !goldenIds.includes(c.id))).toEqual([]);
    expect(parsed.value.cases.some((c) => c.status === 'ok')).toBe(true);
    expect(parsed.value.cases.some((c) => c.status === 'error')).toBe(true);
  });

  test.each([
    ['not-json', /not valid JSON/],
    ['missing-golden-path', /golden\.path/],
    ['bad-status', /status/],
    ['bad-retrieved', /retrieved/],
    ['duplicate-id', /duplicate/],
  ])('malformed run %s fails the results reader with a named message', (name, pattern) => {
    const r = parseResults(fixture(`malformed/${name}/results.json`));

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error).toMatch(pattern);
  });

  test('malformed run unknown-id parses but names a case the golden file does not contain', () => {
    const goldenIds = parseCases(fixture('golden.jsonl')).cases.map((c) => c.id);
    const parsed = parseResults(fixture('malformed/unknown-id/results.json'));
    if (!parsed.ok) throw new Error(parsed.error);

    expect(parsed.value.cases.filter((c) => !goldenIds.includes(c.id)).map((c) => c.id)).toEqual(['zz-99']);
  });

  test('malformed run missing-golden points at a golden file that does not exist', () => {
    const parsed = parseResults(fixture('malformed/missing-golden/results.json'));
    if (!parsed.ok) throw new Error(parsed.error);

    expect(existsSync(repoPath(parsed.value.goldenPath))).toBe(false);
  });

  test('malformed run bad-golden parses, but its golden file has a line error', () => {
    const parsed = parseResults(fixture('malformed/bad-golden/results.json'));
    if (!parsed.ok) throw new Error(parsed.error);
    const { errors } = parseCases(fixture('malformed/bad-golden/golden.jsonl'));

    expect(existsSync(repoPath(parsed.value.goldenPath))).toBe(true);
    expect(errors.map((e) => e.line)).toEqual([1]);
  });
});
