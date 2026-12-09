import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadGolden } from './golden.js';
import { runValidate } from './validate-command.js';

// Copy of the real line shape in golden/foreman-docs/cases.jsonl (extra fields included).
const REAL_LINE =
  '{"id":"sd-01","category":"single-doc","question":"How often does Foreman check GitHub for newly labelled issues, and what controls that?","expectedSources":["architecture.md"],"referenceAnswer":"GitHub sync polls on an interval set by FOREMAN_POLL_SECONDS.","shouldAbstain":false}';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'golden-test-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function fixture(content: string | Buffer): Promise<string> {
  const path = join(dir, 'cases.jsonl');
  await writeFile(path, content);
  return path;
}

async function expectError(content: string | Buffer, pattern: RegExp): Promise<void> {
  const result = await loadGolden(await fixture(content));
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toMatch(pattern);
}

describe('loadGolden', () => {
  it('parses a valid file in order', async () => {
    const content = `${REAL_LINE}\n{"id":"sd-02","question":"Second?"}\n`;
    const result = await loadGolden(await fixture(content));
    expect(result).toEqual({
      ok: true,
      golden: {
        sha256: expect.any(String),
        cases: [
          {
            id: 'sd-01',
            question:
              'How often does Foreman check GitHub for newly labelled issues, and what controls that?',
          },
          { id: 'sd-02', question: 'Second?' },
        ],
      },
    });
  });

  it('ignores extra fields', async () => {
    const result = await loadGolden(await fixture(REAL_LINE));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Object.keys(result.golden.cases[0] ?? {}).sort()).toEqual(['id', 'question']);
    }
  });

  it('hashes the raw bytes, including BOM, CRLF and blank lines', async () => {
    const bytes = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(`${REAL_LINE}\r\n\r\n{"id":"b","question":"q"}\r\n`),
    ]);
    const result = await loadGolden(await fixture(bytes));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.golden.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
      expect(result.golden.cases.map((c) => c.id)).toEqual(['sd-01', 'b']);
    }
  });

  it('rejects a missing file', async () => {
    const result = await loadGolden(join(dir, 'nope.jsonl'));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/cannot read golden file/);
  });

  it('rejects an unreadable path (a directory)', async () => {
    const result = await loadGolden(dir);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/cannot read golden file/);
  });

  it('rejects a malformed line with its line number', async () => {
    await expectError(`${REAL_LINE}\n{not json}\n`, /line 2: malformed JSON/);
  });

  it('rejects a non-object line', async () => {
    await expectError('[1,2]\n', /line 1: expected a JSON object/);
  });

  it('rejects a missing id', async () => {
    await expectError(`${REAL_LINE}\n{"question":"q"}\n`, /line 2: missing or empty string 'id'/);
  });

  it('rejects a non-string question', async () => {
    await expectError('\n{"id":"a","question":5}\n', /line 2: missing or empty string 'question'/);
  });

  it('rejects a missing question', async () => {
    await expectError('{"id":"a"}\n', /line 1: missing or empty string 'question'/);
  });

  it('rejects duplicate ids', async () => {
    await expectError(
      `${REAL_LINE}\n{"id":"x","question":"q"}\n${REAL_LINE}\n`,
      /line 3: duplicate id 'sd-01' \(first seen on line 1\)/,
    );
  });

  it('rejects an empty file', async () => {
    await expectError('', /contains no cases/);
  });

  it('rejects a file with only blank lines', async () => {
    await expectError('\n  \n\n', /contains no cases/);
  });

  it('rejects invalid UTF-8', async () => {
    await expectError(Buffer.from([0xff, 0xfe, 0x7b]), /not valid UTF-8/);
  });
});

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
