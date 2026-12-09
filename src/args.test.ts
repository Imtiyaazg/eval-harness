import { describe, expect, test } from 'vitest';
import { parseRunArgs } from './args.js';

const base = ['--golden', 'cases.jsonl', '--target', 'http://localhost:3000'];

function expectOk(argv: string[]) {
  const result = parseRunArgs(argv);
  if (!result.ok) {
    throw new Error(`expected ok, got error: ${result.error}`);
  }
  return result.options;
}

function expectError(argv: string[]): string {
  const result = parseRunArgs(argv);
  if (result.ok) {
    throw new Error('expected a usage error, got ok');
  }
  expect(result.error.length).toBeGreaterThan(0);
  return result.error;
}

describe('parseRunArgs: valid input', () => {
  test('required flags only applies the defaults', () => {
    const options = expectOk(base);
    expect(options).toEqual({
      golden: 'cases.jsonl',
      target: 'http://localhost:3000',
      out: 'runs/',
      concurrency: 2,
      label: null,
    });
  });

  test('all flags are read', () => {
    const options = expectOk([
      ...base,
      '--out',
      'results',
      '--concurrency',
      '5',
      '--label',
      'nightly',
    ]);
    expect(options).toEqual({
      golden: 'cases.jsonl',
      target: 'http://localhost:3000',
      out: 'results',
      concurrency: 5,
      label: 'nightly',
    });
  });

  test('https target is accepted', () => {
    const options = expectOk(['--golden', 'g.jsonl', '--target', 'https://bot.example.com/']);
    expect(options.target).toBe('https://bot.example.com/');
  });

  test('concurrency of 1 is accepted', () => {
    expect(expectOk([...base, '--concurrency', '1']).concurrency).toBe(1);
  });

  test('flags may appear in any order', () => {
    const options = expectOk(['--concurrency', '3', '--target', 'http://x', '--golden', 'g.jsonl']);
    expect(options.golden).toBe('g.jsonl');
    expect(options.target).toBe('http://x');
    expect(options.concurrency).toBe(3);
  });
});

describe('parseRunArgs: usage errors', () => {
  test('missing --golden is an error', () => {
    expectError(['--target', 'http://localhost:3000']);
  });

  test('missing --target is an error', () => {
    expectError(['--golden', 'cases.jsonl']);
  });

  test('no arguments is an error', () => {
    expectError([]);
  });

  test('empty --golden value is an error', () => {
    expectError(['--golden', '', '--target', 'http://x']);
  });

  test('--golden without a value is an error', () => {
    expectError(['--golden']);
  });

  test('target with a non-http scheme is an error', () => {
    expectError(['--golden', 'g.jsonl', '--target', 'ftp://example.com']);
  });

  test('target with file scheme is an error', () => {
    expectError(['--golden', 'g.jsonl', '--target', 'file:///etc/passwd']);
  });

  test('target that is not a URL is an error', () => {
    expectError(['--golden', 'g.jsonl', '--target', 'localhost:3000']);
  });

  test('empty --target value is an error', () => {
    expectError(['--golden', 'g.jsonl', '--target', '']);
  });

  test('empty --out value is an error', () => {
    expectError([...base, '--out', '']);
  });

  test.each(['0', '-1', '1.5', 'abc', '', '2x', ' 2', '1e2'])(
    'concurrency %j is an error',
    (value) => {
      expectError([...base, '--concurrency', value]);
    },
  );

  test('--label without a value is an error', () => {
    expectError([...base, '--label']);
  });

  test('unknown flag is an error', () => {
    const error = expectError([...base, '--verbose']);
    expect(error).toContain('--verbose');
  });

  test('extra positional argument is an error', () => {
    expectError([...base, 'extra']);
  });
});
