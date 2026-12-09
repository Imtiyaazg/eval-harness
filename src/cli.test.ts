import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { USAGE } from './validate-command.js';

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../test/fixtures/${name}`, import.meta.url));

const originalArgv = process.argv;

// Drives cli.ts through process.argv with stdio captured. cli.ts runs on import,
// so the module is re-imported fresh for each invocation.
async function runCli(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  process.argv = ['node', 'cli.js', ...args];
  vi.resetModules();
  process.exitCode = undefined;

  const out: string[] = [];
  const err: string[] = [];
  const outSpy = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation((chunk: string | Uint8Array): boolean => {
      out.push(String(chunk));
      return true;
    });
  const errSpy = vi
    .spyOn(process.stderr, 'write')
    .mockImplementation((chunk: string | Uint8Array): boolean => {
      err.push(String(chunk));
      return true;
    });

  try {
    await import('./cli.js');
    return { code: Number(process.exitCode ?? 0), stdout: out.join(''), stderr: err.join('') };
  } finally {
    outSpy.mockRestore();
    errSpy.mockRestore();
  }
}

afterEach(() => {
  process.argv = originalArgv;
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

describe('cli validate', () => {
  it('S1: validate on a valid file exits 0 and prints the summary', async () => {
    const result = await runCli('validate', fixture('valid.jsonl'));

    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      'single-chunk: 1\nmulti-chunk: 1\nunanswerable: 1\nambiguous: 1\ntotal: 4\n',
    );
    expect(result.stderr).toBe('');
  });

  it('S2: validate on a duplicate id exits 1 and prints the error to stderr', async () => {
    const result = await runCli('validate', fixture('duplicate-id.jsonl'));

    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(
      'line 3: duplicate id "d-01" (first seen on line 1)\n1 error(s)\n',
    );
  });

  it('S4: validate on invalid JSON exits 1 and reports the line number', async () => {
    const result = await runCli('validate', fixture('invalid-json.jsonl'));

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/^line 3: invalid JSON: .*\n1 error\(s\)\n$/);
  });

  it('S5: validate on a missing file exits 1 and names the path', async () => {
    const path = fixture('does-not-exist.jsonl');
    const result = await runCli('validate', path);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(`cannot read file "${path}"`);
  });

  it('S11: validate with no path exits 2 and prints the usage message', async () => {
    const result = await runCli('validate');

    expect(result.code).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe(`${USAGE}\n`);
  });

  it('an unknown command exits 2 and prints the top-level usage', async () => {
    const result = await runCli('nope');

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('usage: eval-harness <command>');
    expect(result.stderr).toContain('validate <path>');
    expect(result.stderr).toContain('score <runDir>');
  });

  it('no command exits 2 and prints the top-level usage', async () => {
    const result = await runCli();

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('usage: eval-harness <command>');
  });
});
