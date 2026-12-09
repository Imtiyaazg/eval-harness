import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { runValidate } from './validate-command.js';

// Resolved relative to this test file, not the working directory.
const GOLDEN_PATH = fileURLToPath(
  new URL('../golden/foreman-docs/cases.jsonl', import.meta.url),
);

describe('golden/foreman-docs/cases.jsonl', () => {
  it('validates unmodified with exit 0, 40 cases, and the expected counts per type', () => {
    const out: string[] = [];
    const err: string[] = [];

    const code = runValidate([GOLDEN_PATH], {
      out: (s) => out.push(s),
      err: (s) => err.push(s),
    });

    expect(err).toEqual([]);
    expect(code).toBe(0);
    expect(out).toEqual([
      'single-chunk: 20',
      'multi-chunk: 8',
      'unanswerable: 8',
      'ambiguous: 4',
      'total: 40',
    ]);
  });
});
