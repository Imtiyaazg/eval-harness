import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { runValidate, USAGE, type Io } from './validate-command.js';

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../test/fixtures/${name}`, import.meta.url));

function capture(): Io & { stdout: string[]; stderr: string[] } {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    stdout,
    stderr,
    out: (s) => stdout.push(s),
    err: (s) => stderr.push(s),
  };
}

describe('runValidate', () => {
  it('S1: a valid file returns 0 and prints a count per type and the total', () => {
    const io = capture();

    expect(runValidate([fixture('valid.jsonl')], io)).toBe(0);
    expect(io.stdout).toEqual([
      'single-chunk: 1',
      'multi-chunk: 1',
      'unanswerable: 1',
      'ambiguous: 1',
      'total: 4',
    ]);
    expect(io.stderr).toEqual([]);
  });

  it('S2: a duplicate id returns 1 and names the id and both line numbers', () => {
    const io = capture();

    expect(runValidate([fixture('duplicate-id.jsonl')], io)).toBe(1);
    expect(io.stderr).toEqual([
      'line 3: duplicate id "d-01" (first seen on line 1)',
      '1 error(s)',
    ]);
    expect(io.stdout).toEqual([]);
  });

  it('S4: invalid JSON returns 1 and reports the physical line number, counting blank lines', () => {
    const io = capture();

    expect(runValidate([fixture('invalid-json.jsonl')], io)).toBe(1);
    expect(io.stderr).toHaveLength(2);
    expect(io.stderr[0]).toMatch(/^line 3: invalid JSON: /);
    expect(io.stderr[1]).toBe('1 error(s)');
    expect(io.stdout).toEqual([]);
  });

  it('S5: a missing file returns 1 and prints a clear error naming the path', () => {
    const io = capture();
    const path = fixture('does-not-exist.jsonl');

    expect(runValidate([path], io)).toBe(1);
    expect(io.stderr).toEqual([`error: cannot read file "${path}": ENOENT`]);
    expect(io.stdout).toEqual([]);
  });

  it('S5: an unreadable file with an injected reader returns 1 and names the path and error code', () => {
    const io = capture();
    const denied = Object.assign(new Error('permission denied'), { code: 'EACCES' });
    const readFile = vi.fn(() => {
      throw denied;
    });

    expect(runValidate(['cases.jsonl'], io, readFile)).toBe(1);
    expect(readFile).toHaveBeenCalledWith('cases.jsonl', 'utf8');
    expect(io.stderr).toEqual(['error: cannot read file "cases.jsonl": EACCES']);
  });

  it('S11: no path argument returns 2 and prints the usage message', () => {
    const io = capture();

    expect(runValidate([], io)).toBe(2);
    expect(io.stderr).toEqual([USAGE]);
    expect(io.stdout).toEqual([]);
  });

  it('S11: an empty path argument returns 2 and prints the usage message', () => {
    const io = capture();

    expect(runValidate([''], io)).toBe(2);
    expect(io.stderr).toEqual([USAGE]);
  });

  it('S11: extra arguments return 2 and print the usage message', () => {
    const io = capture();

    expect(runValidate([fixture('valid.jsonl'), 'extra'], io)).toBe(2);
    expect(io.stderr).toEqual([USAGE]);
    expect(io.stdout).toEqual([]);
  });

  it('an empty file returns 1 with the no-cases error and no line prefix', () => {
    const io = capture();

    expect(runValidate([fixture('empty.jsonl')], io)).toBe(1);
    expect(io.stderr).toEqual(['file contains no cases', '1 error(s)']);
  });
});
