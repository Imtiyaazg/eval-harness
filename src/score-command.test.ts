import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeJudgeProvider, type FakeJudgeResponse } from './judge.js';
import { runScore, type ScoreDeps } from './score-command.js';

let dir: string;
let goldenPath: string;
let out: string[];
let err: string[];
const io = {
  out: (s: string) => void out.push(s),
  err: (s: string) => void err.push(s),
};

const goldenLines = [
  {
    id: 'a',
    type: 'single-chunk',
    question: 'q?',
    expectedSources: ['x.md'],
    referenceAnswer: 'ref',
    mustMention: ['Foo'],
    shouldAbstain: false,
  },
  {
    id: 'b',
    type: 'unanswerable',
    question: 'q2?',
    expectedSources: [],
    referenceAnswer: null,
    shouldAbstain: true,
  },
];
const goldenText = `${goldenLines.map((l) => JSON.stringify(l)).join('\n')}\n`;
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

const okEntries = [
  {
    caseId: 'a',
    status: 'ok',
    httpStatus: 200,
    latencyMs: 1,
    body: {
      answer: 'foo bar',
      abstained: false,
      citations: [{ chunkId: 'x.md#1' }],
      retrieved: [{ chunkId: 'x.md#1' }],
    },
  },
  {
    caseId: 'b',
    status: 'ok',
    httpStatus: 200,
    latencyMs: 1,
    body: { answer: '', abstained: true, citations: [], retrieved: [] },
  },
];

async function writeResultsFile(over: Record<string, unknown> = {}): Promise<void> {
  const doc = {
    runId: 'r1',
    golden: { path: goldenPath, sha256: sha(goldenText) },
    cases: okEntries,
    ...over,
  };
  await writeFile(join(dir, 'results.json'), JSON.stringify(doc));
}

const noOutputs = () => {
  expect(existsSync(join(dir, 'scores.json'))).toBe(false);
  expect(existsSync(join(dir, 'scores.json.tmp'))).toBe(false);
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'score-cmd-'));
  goldenPath = join(dir, 'golden.jsonl');
  await writeFile(goldenPath, goldenText);
  out = [];
  err = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const KEY = 'sk-test-secret-key-123';
const goodVerdict = JSON.stringify({ faithful: true, matchesReference: false, reason: 'ok' });

function judgeDeps(script: FakeJudgeResponse[], env?: Record<string, string>) {
  const fake = new FakeJudgeProvider(script);
  let built = 0;
  const deps: ScoreDeps = {
    env: env ?? { JUDGE_MODEL: 'other/model', OPENROUTER_API_KEY: KEY },
    createJudgeProvider: () => {
      built++;
      return fake;
    },
  };
  return { fake, deps, built: () => built };
}

describe('runScore --judge', () => {
  it('writes the judge section and prints a one-line summary (S5)', async () => {
    await writeResultsFile();
    const { fake, deps } = judgeDeps([goodVerdict]);
    expect(await runScore([dir, '--judge'], io, deps)).toBe(0);
    const scores = JSON.parse(await readFile(join(dir, 'scores.json'), 'utf8'));
    expect(scores.judge.model).toBe('other/model');
    expect(scores.judge.cases).toEqual([
      { caseId: 'a', status: 'ok', faithful: true, matchesReference: false, reason: 'ok' },
    ]);
    expect(scores.judge.aggregate).toMatchObject({ judged: 1, errors: 0, meanFaithful: 1 });
    expect(scores.generation.overall.scored).toBe(2);
    expect(fake.prompts).toHaveLength(1);
    expect(out.filter((l) => l.includes('judge other/model'))).toHaveLength(1);
  });

  it.each([
    [{ OPENROUTER_API_KEY: KEY }, 'JUDGE_MODEL'],
    [{ JUDGE_MODEL: 'other/model' }, 'OPENROUTER_API_KEY'],
    [{ JUDGE_MODEL: 'other/model', OPENROUTER_API_KEY: '  ' }, 'OPENROUTER_API_KEY'],
  ])('exits 2 naming the missing variable, before any file read or provider (S6) %j', async (env, name) => {
    // No results.json exists: exit 2 (not 1) proves config is checked before any file read.
    const { fake, deps, built } = judgeDeps([goodVerdict], env);
    expect(await runScore([dir, '--judge'], io, deps)).toBe(2);
    expect(err.join(' ')).toContain(name);
    expect(err.join(' ')).not.toContain(KEY);
    expect(built()).toBe(0);
    expect(fake.prompts).toHaveLength(0);
    noOutputs();
  });

  it('without --judge makes no judge calls, needs no env and writes no judge key (S7)', async () => {
    await writeResultsFile();
    const { fake, deps, built } = judgeDeps([goodVerdict], {});
    expect(await runScore([dir], io, deps)).toBe(0);
    expect(built()).toBe(0);
    expect(fake.prompts).toHaveLength(0);
    const text = await readFile(join(dir, 'scores.json'), 'utf8');
    expect(JSON.parse(text)).not.toHaveProperty('judge');
    expect(out.join(' ')).not.toContain('judge');
  });

  it('never lets the key reach output, errors or scores.json (S6)', async () => {
    await writeResultsFile();
    const { deps } = judgeDeps([new Error(`boom ${KEY}`), new Error(`boom ${KEY}`)]);
    expect(await runScore([dir, '--judge'], io, deps)).toBe(0);
    const scores = JSON.parse(await readFile(join(dir, 'scores.json'), 'utf8'));
    expect(scores.judge.cases[0]).toMatchObject({ status: 'judge-error' });
    const everything = [...out, ...err, JSON.stringify(scores)].join(' ');
    expect(everything).not.toContain(KEY);
  });

  it('redacts the key from a provider construction failure', async () => {
    await writeResultsFile();
    const deps: ScoreDeps = {
      env: { JUDGE_MODEL: 'm', OPENROUTER_API_KEY: KEY },
      createJudgeProvider: () => {
        throw new Error(`bad ${KEY}`);
      },
    };
    expect(await runScore([dir, '--judge'], io, deps)).toBe(1);
    expect(err.join(' ')).not.toContain(KEY);
    noOutputs();
  });

  it('rejects a repeated --judge flag with usage', async () => {
    expect(await runScore([dir, '--judge', '--judge'], io)).toBe(2);
    expect(err.join(' ')).toContain('[--judge]');
  });
});

describe('runScore', () => {
  it('writes scores.json and exits 0 for valid input (S9)', async () => {
    await writeResultsFile();
    expect(await runScore([dir], io)).toBe(0);
    const scores = JSON.parse(await readFile(join(dir, 'scores.json'), 'utf8'));
    expect(scores.runId).toBe('r1');
    expect(scores.generation.overall.scored).toBe(2);
    expect(scores.generation.overall.abstention.accuracy).toBe(1);
    expect(scores.generation.byType['single-chunk'].citation.rate).toBe(1);
    expect(scores.generation.cases).toHaveLength(2);
    expect(out.join('\n')).toContain('scores.json');
    expect(existsSync(join(dir, 'scores.json.tmp'))).toBe(false);
  });

  it('adds retrieval scores beside the generation scores and prints a table', async () => {
    const withSource = okEntries.map((e) =>
      e.caseId === 'a'
        ? { ...e, body: { ...e.body, retrieved: [{ chunkId: 'x.md#1', source: 'x.md' }] } }
        : e,
    );
    await writeResultsFile({ cases: withSource });
    expect(await runScore([dir], io)).toBe(0);
    const scores = JSON.parse(await readFile(join(dir, 'scores.json'), 'utf8'));
    expect(scores.retrieval.cases).toHaveLength(2);
    expect(scores.retrieval.byType['single-chunk']).toMatchObject({ scored: 1, meanHit1: 1 });
    expect(out.join('\n')).toContain('hit@1');
  });

  it('uses --golden over the recorded path', async () => {
    const other = join(dir, 'other.jsonl');
    await writeFile(other, goldenText);
    await writeResultsFile({ golden: { path: join(dir, 'missing.jsonl'), sha256: sha(goldenText) } });
    expect(await runScore([dir, '--golden', other], io)).toBe(0);
  });

  it('overwrites an existing scores.json on re-score', async () => {
    await writeResultsFile();
    await writeFile(join(dir, 'scores.json'), 'stale');
    expect(await runScore([dir], io)).toBe(0);
    expect(JSON.parse(await readFile(join(dir, 'scores.json'), 'utf8')).runId).toBe('r1');
  });

  it.each([[[]], [['a', 'b']], [['--golden']], [['a', '--bogus']], [['a', '--golden', 'g', '--golden', 'h']]])(
    'exits 2 with usage for bad args %j',
    async (args) => {
      expect(await runScore(args, io)).toBe(2);
      expect(err.join('\n')).toContain('usage:');
    },
  );

  describe('S10 failures exit 1 and write nothing', () => {
    it('missing results.json', async () => {
      expect(await runScore([dir], io)).toBe(1);
      expect(err.join('\n')).toContain('cannot read results file');
      noOutputs();
    });

    it('invalid JSON in results.json', async () => {
      await writeFile(join(dir, 'results.json'), '{nope');
      expect(await runScore([dir], io)).toBe(1);
      expect(err.join('\n')).toContain('not valid JSON');
      noOutputs();
    });

    it('wrong results shape', async () => {
      await writeFile(join(dir, 'results.json'), JSON.stringify({ golden: { sha256: 'x' } }));
      expect(await runScore([dir], io)).toBe(1);
      expect(err.join('\n')).toContain("'cases'");
      noOutputs();
    });

    it('unreadable golden file', async () => {
      await writeResultsFile({ golden: { path: join(dir, 'gone.jsonl'), sha256: sha(goldenText) } });
      expect(await runScore([dir], io)).toBe(1);
      expect(err.join('\n')).toContain('cannot read golden file');
      noOutputs();
    });

    it('invalid golden file', async () => {
      const bad = 'not json\n';
      await writeFile(goldenPath, bad);
      await writeResultsFile({ golden: { path: goldenPath, sha256: sha(bad) } });
      expect(await runScore([dir], io)).toBe(1);
      expect(err.join('\n')).toContain('golden file');
      noOutputs();
    });

    it('golden sha256 mismatch', async () => {
      await writeResultsFile({ golden: { path: goldenPath, sha256: 'deadbeef' } });
      expect(await runScore([dir], io)).toBe(1);
      expect(err.join('\n')).toContain('sha256');
      noOutputs();
    });

    it('case id not in the golden set', async () => {
      await writeResultsFile({ cases: [...okEntries, { ...okEntries[0], caseId: 'zzz' }] });
      expect(await runScore([dir], io)).toBe(1);
      expect(err.join('\n')).toContain("'zzz'");
      noOutputs();
    });

    it('duplicate case id', async () => {
      await writeResultsFile({ cases: [...okEntries, okEntries[0]] });
      expect(await runScore([dir], io)).toBe(1);
      expect(err.join('\n')).toContain('duplicate');
      noOutputs();
    });
  });
});
