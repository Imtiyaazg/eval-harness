import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { main } from './cli.js';
import { GATE_USAGE } from './gate-command.js';
import { FakeJudgeProvider } from './judge.js';
import { USAGE as VALIDATE_USAGE } from './validate-command.js';
import { startStub, type StubHandler, type StubServer } from './test-support/stub-server.js';

const okBody = JSON.stringify({ answer: 'a', citations: [], retrieved: [] });

const respond: StubHandler = (_req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(okBody);
};

interface Doc {
  runId: string;
  targetUrl: string;
  label: string | null;
  caseCount: number;
  golden: { path: string; sha256: string };
  cases: { caseId: string; status: string; httpStatus: number | null; body?: unknown; latencyMs: number }[];
}

let dir: string;
let stub: StubServer | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cli-test-'));
});

afterEach(async () => {
  await stub?.close();
  stub = undefined;
  await rm(dir, { recursive: true, force: true });
});

async function golden(n: number): Promise<string> {
  const path = join(dir, 'cases.jsonl');
  const lines = Array.from({ length: n }, (_, i) => JSON.stringify({ id: `c${i + 1}`, question: `q${i + 1}` }));
  await writeFile(path, `${lines.join('\n')}\n`);
  return path;
}

async function run(args: string[], timeoutMs?: number) {
  let out = '';
  let err = '';
  const code = await main(args, {
    stdout: { write: (t) => (out += t) },
    stderr: { write: (t) => (err += t) },
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  return { code, out, err };
}

async function readDoc(outDir: string): Promise<Doc> {
  const [id] = await readdir(outDir);
  return JSON.parse(await readFile(join(outDir, id as string, 'results.json'), 'utf8')) as Doc;
}

describe('main run', () => {
  test('S1: records every case with body and latency', async () => {
    stub = await startStub(respond);
    const g = await golden(3);
    const out = join(dir, 'out');
    const r = await run(['run', '--golden', g, '--target', stub.url, '--out', out, '--label', 'x']);
    expect(r.code).toBe(0);
    const doc = await readDoc(out);
    expect(doc.caseCount).toBe(3);
    expect(doc.label).toBe('x');
    expect(doc.targetUrl).toBe(stub.url);
    expect(doc.golden.path).toBe(g);
    expect(doc.golden.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(doc.cases.map((c) => c.caseId)).toEqual(['c1', 'c2', 'c3']);
    for (const c of doc.cases) {
      expect(c.status).toBe('ok');
      expect(c.body).toEqual(JSON.parse(okBody));
      expect(c.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });

  test('S2: a 500 is recorded and the others complete', async () => {
    stub = await startStub((req, res, body) => {
      if (body.includes('q2')) {
        res.writeHead(500);
        res.end('boom');
      } else respond(req, res, body);
    });
    const out = join(dir, 'out');
    const r = await run(['run', '--golden', await golden(3), '--target', stub.url, '--out', out]);
    expect(r.code).toBe(0);
    const doc = await readDoc(out);
    expect(doc.cases.map((c) => c.status)).toEqual(['ok', 'http_error', 'ok']);
    expect(doc.cases[1]?.httpStatus).toBe(500);
  });

  test('S3: a hanging case is a timeout and the run completes', async () => {
    stub = await startStub((req, res, body) => {
      if (body.includes('q1')) return;
      respond(req, res, body);
    });
    const out = join(dir, 'out');
    const r = await run(['run', '--golden', await golden(2), '--target', stub.url, '--out', out], 200);
    expect(r.code).toBe(0);
    const doc = await readDoc(out);
    expect(doc.cases.map((c) => c.status)).toEqual(['timeout', 'ok']);
  });

  test('S4: unreachable target records every case as an error', async () => {
    const dead = await startStub(respond);
    const url = dead.url;
    await dead.close();
    const out = join(dir, 'out');
    const r = await run(['run', '--golden', await golden(2), '--target', url, '--out', out]);
    expect(r.code).toBe(0);
    const doc = await readDoc(out);
    expect(doc.cases.map((c) => c.status)).toEqual(['network_error', 'network_error']);
  });

  test('S5: two runs get separate directories and ids', async () => {
    stub = await startStub(respond);
    const g = await golden(1);
    const out = join(dir, 'out');
    await run(['run', '--golden', g, '--target', stub.url, '--out', out]);
    await run(['run', '--golden', g, '--target', stub.url, '--out', out]);
    const ids = await readdir(out);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  test('S6: a body outside the contract is a contract error', async () => {
    stub = await startStub((_req, res) => {
      res.writeHead(200);
      res.end(JSON.stringify({ answer: 1 }));
    });
    const out = join(dir, 'out');
    const r = await run(['run', '--golden', await golden(1), '--target', stub.url, '--out', out]);
    expect(r.code).toBe(0);
    expect((await readDoc(out)).cases[0]?.status).toBe('contract_error');
  });

  test('S7: invalid JSON and credentials in the target are handled', async () => {
    stub = await startStub((_req, res) => {
      res.writeHead(200);
      res.end('not json');
    });
    const out = join(dir, 'out');
    const target = stub.url.replace('http://', 'http://user:secret@');
    const r = await run(['run', '--golden', await golden(1), '--target', target, '--out', out]);
    expect(r.code).toBe(0);
    const doc = await readDoc(out);
    expect(doc.cases[0]?.status).toBe('invalid_json');
    expect(JSON.stringify(doc)).not.toContain('secret');
  });

  test('S9: concurrency is bounded and output is in golden order', async () => {
    stub = await startStub((req, res, body) => {
      setTimeout(() => respond(req, res, body), body.includes('q1') ? 80 : 10);
    });
    const out = join(dir, 'out');
    const r = await run(['run', '--golden', await golden(6), '--target', stub.url, '--out', out]);
    expect(r.code).toBe(0);
    expect(stub.peakInFlight()).toBe(2);
    const doc = await readDoc(out);
    expect(doc.cases.map((c) => c.caseId)).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
  });
});

describe('main errors (S8)', () => {
  test.each([
    ['no subcommand', []],
    ['unknown subcommand', ['nope']],
    ['missing golden', ['run', '--target', 'http://127.0.0.1:1']],
    ['bad target', ['run', '--golden', 'x', '--target', 'ftp://h']],
    ['bad concurrency', ['run', '--golden', 'x', '--target', 'http://h', '--concurrency', '0']],
    ['unknown flag', ['run', '--golden', 'x', '--target', 'http://h', '--wat']],
  ])('usage error: %s', async (_name, args) => {
    const r = await run(args);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('error:');
    expect(r.out).toBe('');
  });

  test('missing golden file writes nothing', async () => {
    const out = join(dir, 'out');
    const r = await run(['run', '--golden', join(dir, 'nope.jsonl'), '--target', 'http://127.0.0.1:1', '--out', out]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('cannot read golden file');
    await expect(readdir(out)).rejects.toThrow();
  });

  test('malformed golden file writes no results.json', async () => {
    const g = join(dir, 'bad.jsonl');
    await writeFile(g, '{oops\n');
    const out = join(dir, 'out');
    const r = await run(['run', '--golden', g, '--target', 'http://127.0.0.1:1', '--out', out]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('line 1');
    await expect(readdir(out)).rejects.toThrow();
  });

  test('unwritable out dir fails with non-zero exit and no HTTP call', async () => {
    stub = await startStub(respond);
    const blocker = join(dir, 'file');
    await writeFile(blocker, 'x');
    const r = await run(['run', '--golden', await golden(1), '--target', stub.url, '--out', join(blocker, 'sub')]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('output directory');
    expect(stub.requests()).toHaveLength(0);
  });
});

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../test/fixtures/${name}`, import.meta.url));

describe('main score (W3)', () => {
  test('score writes scores.json end to end from a stub run', async () => {
    stub = await startStub((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ answer: 'a', abstained: false, citations: [], retrieved: [] }));
    });
    const out = join(dir, 'out');
    const r = await run(['run', '--golden', fixture('valid.jsonl'), '--target', stub.url, '--out', out]);
    expect(r.code).toBe(0);
    const [runId] = await readdir(out);
    const runDir = join(out, runId as string);
    const s = await run(['score', runDir]);
    expect(s.code).toBe(0);
    expect(s.err).toBe('');
    expect(s.out).toContain(join(runDir, 'scores.json'));
    const scores = JSON.parse(await readFile(join(runDir, 'scores.json'), 'utf8')) as {
      generation: { overall: { scored: number } };
    };
    expect(scores.generation.overall.scored).toBe(4);
  });

  test('score with no run dir exits 2 and prints the score usage', async () => {
    const r = await run(['score']);
    expect(r.code).toBe(2);
    expect(r.out).toBe('');
    expect(r.err).toContain('usage: eval-harness score <run-dir>');
  });

  test('score --judge with missing config exits 2 naming the variable and makes no HTTP call', async () => {
    stub = await startStub(respond);
    let out = '';
    let err = '';
    const code = await main(['score', dir, '--judge'], {
      stdout: { write: (t) => (out += t) },
      stderr: { write: (t) => (err += t) },
      env: { OPENROUTER_API_KEY: 'sk-cli-secret' },
    });
    expect(code).toBe(2);
    expect(out).toBe('');
    expect(err).toContain('JUDGE_MODEL');
    expect(err).not.toContain('sk-cli-secret');
    expect(stub.requests()).toHaveLength(0);
  });

  test('score --judge passes env and provider factory through main', async () => {
    stub = await startStub((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ answer: 'a', abstained: false, citations: [], retrieved: [] }));
    });
    const out = join(dir, 'out');
    await run(['run', '--golden', fixture('valid.jsonl'), '--target', stub.url, '--out', out]);
    const [runId] = await readdir(out);
    const runDir = join(out, runId as string);
    const verdict = JSON.stringify({ faithful: true, matchesReference: true, reason: 'ok' });
    const fake = new FakeJudgeProvider(Array.from({ length: 10 }, () => verdict));
    let stdout = '';
    const code = await main(['score', runDir, '--judge'], {
      stdout: { write: (t) => (stdout += t) },
      stderr: { write: () => undefined },
      env: { JUDGE_MODEL: 'other/model', OPENROUTER_API_KEY: 'sk-cli-secret' },
      createJudgeProvider: () => fake,
    });
    expect(code).toBe(0);
    expect(stdout).toContain('judge other/model');
    const scores = JSON.parse(await readFile(join(runDir, 'scores.json'), 'utf8')) as {
      judge: { model: string };
    };
    expect(scores.judge.model).toBe('other/model');
  });

  test('the top-level usage lists score', async () => {
    const r = await run(['nope']);
    expect(r.err).toContain('score <run-dir>');
  });
});

describe('main diff (W4)', () => {
  test('diff on two scored runs exits 0, prints the summary and writes diff.json', async () => {
    stub = await startStub((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ answer: 'a', abstained: false, citations: [], retrieved: [] }));
    });
    const out = join(dir, 'out');
    const golden = fixture('valid.jsonl');
    for (let i = 0; i < 2; i++) {
      const r = await run(['run', '--golden', golden, '--target', stub.url, '--out', out]);
      expect(r.code).toBe(0);
    }
    const runIds = (await readdir(out)).sort();
    expect(runIds).toHaveLength(2);
    const baseDir = join(out, runIds[0] as string);
    const newDir = join(out, runIds[1] as string);
    for (const d of [baseDir, newDir]) {
      const s = await run(['score', d]);
      expect(s.code).toBe(0);
    }

    const r = await run(['diff', baseDir, newDir]);
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
    expect(r.out).toContain('regressions 0, improvements 0');
    expect(r.out).toContain('deltas (new - baseline):');
    expect(r.out).toContain(`diff: ${join(newDir, 'diff.json')}`);
    const diff = JSON.parse(await readFile(join(newDir, 'diff.json'), 'utf8')) as {
      counts: { regressions: number; improvements: number };
    };
    expect(diff.counts.regressions).toBe(0);
    expect(diff.counts.improvements).toBe(0);
  });

  test('diff with a missing argument exits 2 with the diff usage', async () => {
    const r = await run(['diff', dir]);
    expect(r.code).toBe(2);
    expect(r.out).toBe('');
    expect(r.err).toContain('usage: eval-harness diff <baselineRunDir> <newRunDir> [--force]');
  });
});

describe('main gate (W4)', () => {
  test('gate with no arguments exits 2 with the gate usage', async () => {
    const r = await run(['gate']);
    expect(r.code).toBe(2);
    expect(r.out).toBe('');
    expect(r.err).toContain(GATE_USAGE);
  });

  test('gate with a missing config exits 2 through runGate', async () => {
    const r = await run(['gate', dir, '--config', join(dir, 'nope.json')]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('cannot read config');
  });

  test('gate with every metric at its minimum exits 0 and says it passed', async () => {
    await writeFile(join(dir, 'scores.json'), JSON.stringify({ retrieval: { overall: { meanMrr: 0.9 } } }));
    await writeFile(join(dir, 'thresholds.json'), JSON.stringify({ minimums: { mrr: 0.5 } }));
    const r = await run(['gate', dir, '--config', join(dir, 'thresholds.json')]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('gate passed');
  });

  test('gate with a metric below its minimum exits 1 and names value and limit', async () => {
    await writeFile(join(dir, 'scores.json'), JSON.stringify({ retrieval: { overall: { meanMrr: 0.1 } } }));
    await writeFile(join(dir, 'thresholds.json'), JSON.stringify({ minimums: { mrr: 0.5 } }));
    const r = await run(['gate', dir, '--config', join(dir, 'thresholds.json')]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('FAIL mrr: 0.1000 < minimum 0.5000');
  });
});

describe('main validate', () => {
  test('S1: validate on a valid file exits 0 and prints the summary', async () => {
    const r = await run(['validate', fixture('valid.jsonl')]);
    expect(r.code).toBe(0);
    expect(r.out).toBe('single-chunk: 1\nmulti-chunk: 1\nunanswerable: 1\nambiguous: 1\ntotal: 4\n');
    expect(r.err).toBe('');
  });

  test('S2: validate on a duplicate id exits 1 and prints the error to stderr', async () => {
    const r = await run(['validate', fixture('duplicate-id.jsonl')]);
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    expect(r.err).toBe('line 3: duplicate id "d-01" (first seen on line 1)\n1 error(s)\n');
  });

  test('S4: validate on invalid JSON exits 1 and reports the line number', async () => {
    const r = await run(['validate', fixture('invalid-json.jsonl')]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/^line 3: invalid JSON: .*\n1 error\(s\)\n$/);
  });

  test('S5: validate on a missing file exits 1 and names the path', async () => {
    const path = fixture('does-not-exist.jsonl');
    const r = await run(['validate', path]);
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    expect(r.err).toContain(`cannot read file "${path}"`);
  });

  test('S11: validate with no path exits 2 and prints the usage message', async () => {
    const r = await run(['validate']);
    expect(r.code).toBe(2);
    expect(r.out).toBe('');
    expect(r.err).toBe(`${VALIDATE_USAGE}\n`);
  });

  test('an unknown command exits 2 and lists all commands', async () => {
    const r = await run(['nope']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('usage: eval-harness <command>');
    expect(r.err).toContain('validate <path>');
    expect(r.err).toContain('run --golden');
    expect(r.err).toContain('score <run-dir>');
    expect(r.err).toContain('diff <baselineRunDir> <newRunDir>');
    expect(r.err).toContain('gate <runDir> --config');
  });

  test('no command exits 2 and lists both commands', async () => {
    const r = await run([]);
    expect(r.code).toBe(2);
    expect(r.err).toContain('usage: eval-harness <command>');
  });
});
