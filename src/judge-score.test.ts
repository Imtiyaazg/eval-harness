import { describe, expect, it } from 'vitest';
import type { GoldenCase } from './cases.js';
import { FakeJudgeProvider, type JudgeInput } from './judge.js';
import { judgeCase, judgeRun, REASON_MAX_CHARS } from './judge-score.js';
import { JudgeTransportError } from './openrouter-judge.js';
import type { CaseEntry } from './runner.js';
import type { ResultsInput } from './score.js';

const input: JudgeInput = { question: 'q', answer: 'a', chunks: ['c1'], referenceAnswer: 'r' };
const valid = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({ faithful: true, matchesReference: false, reason: 'because', ...over });

describe('judgeCase', () => {
  it('S1: records a valid verdict with its reason', async () => {
    const fake = new FakeJudgeProvider([valid()]);
    const r = await judgeCase('c1', input, fake);
    expect(r).toEqual({
      caseId: 'c1',
      status: 'ok',
      faithful: true,
      matchesReference: false,
      reason: 'because',
    });
    expect(fake.prompts).toHaveLength(1);
  });

  it('S2: malformed twice gives judge-error after exactly 2 calls', async () => {
    const fake = new FakeJudgeProvider(['not json', '{oops', valid()]);
    const r = await judgeCase('c1', input, fake);
    expect(r).toEqual({ caseId: 'c1', status: 'judge-error', errorCategory: 'invalid_output' });
    expect(fake.prompts).toHaveLength(2);
  });

  it('S3: malformed then valid recovers', async () => {
    const fake = new FakeJudgeProvider(['nope', valid({ faithful: false })]);
    const r = await judgeCase('c1', input, fake);
    expect(r.status).toBe('ok');
    expect(r.faithful).toBe(false);
    expect(fake.prompts).toHaveLength(2);
  });

  it.each([
    ['string boolean', { faithful: 'true' }],
    ['numeric matchesReference', { matchesReference: 1 }],
    ['non-string reason', { reason: 5 }],
    ['missing field', { reason: undefined }],
  ])('wrong types (%s) are invalid output', async (_name, over) => {
    const fake = new FakeJudgeProvider([valid(over), valid(over)]);
    const r = await judgeCase('c1', input, fake);
    expect(r.status).toBe('judge-error');
    expect(r.errorCategory).toBe('invalid_output');
    expect(fake.prompts).toHaveLength(2);
  });

  it.each(['null', '[]', '"text"'])('non-object JSON %s is invalid output', async (raw) => {
    const fake = new FakeJudgeProvider([raw, raw]);
    expect((await judgeCase('c1', input, fake)).status).toBe('judge-error');
  });

  it('a provider error gives judge-error without an invalid-output retry', async () => {
    const fake = new FakeJudgeProvider([new JudgeTransportError('rate_limited'), valid()]);
    const r = await judgeCase('c1', input, fake);
    expect(r).toEqual({ caseId: 'c1', status: 'judge-error', errorCategory: 'rate_limited' });
    expect(fake.prompts).toHaveLength(1);
  });

  it('an unknown thrown error is categorised as network with no message text', async () => {
    const fake = new FakeJudgeProvider([new Error('secret-key-123 leaked')]);
    const r = await judgeCase('c1', input, fake);
    expect(r.errorCategory).toBe('network');
    expect(JSON.stringify(r)).not.toContain('secret-key-123');
  });

  it('truncates reason to 500 characters', async () => {
    const fake = new FakeJudgeProvider([valid({ reason: 'x'.repeat(900) })]);
    const r = await judgeCase('c1', input, fake);
    expect(REASON_MAX_CHARS).toBe(500);
    expect(r.reason).toHaveLength(500);
  });
});

const gc = (id: string, over: Partial<GoldenCase> = {}): GoldenCase => ({
  id,
  type: 'single-chunk',
  question: 'question ' + id,
  expectedSources: [],
  referenceAnswer: 'ref ' + id,
  mustMention: [],
  shouldAbstain: false,
  ...over,
});

const entry = (caseId: string, body: unknown, status: CaseEntry['status'] = 'ok'): CaseEntry => ({
  caseId,
  status,
  httpStatus: 200,
  body,
  latencyMs: 1,
});

const answered = (answer = 'an answer'): unknown => ({
  answer,
  abstained: false,
  citations: [],
  retrieved: [{ chunkId: 'a#1', text: 'chunk text' }, { chunkId: 'a#2' }],
});

const run = (cases: CaseEntry[]): ResultsInput => ({
  runId: 'r1',
  golden: { path: 'g.jsonl', sha256: 'abc' },
  cases,
});

describe('judgeRun', () => {
  it('S10: skips abstained, failed and answerless cases and computes null means', async () => {
    const fake = new FakeJudgeProvider([]);
    const doc = await judgeRun(
      run([
        entry('a', { answer: '', abstained: true, citations: [], retrieved: [] }),
        entry('b', null, 'http_error'),
        entry('c', { abstained: false }),
        entry('unknown', answered()),
      ]),
      [gc('a'), gc('b'), gc('c')],
      fake,
      'm/model',
    );
    expect(fake.prompts).toHaveLength(0);
    expect(doc).toEqual({
      model: 'm/model',
      cases: [],
      aggregate: { judged: 0, errors: 0, meanFaithful: null, meanMatchesReference: null },
    });
  });

  it('judges answered cases, passes chunk texts, and excludes errors from means', async () => {
    const fake = new FakeJudgeProvider([
      valid({ faithful: true, matchesReference: true }),
      valid({ faithful: false, matchesReference: true }),
      'bad',
      'bad',
    ]);
    const doc = await judgeRun(
      run([entry('a', answered()), entry('b', answered()), entry('c', answered()), entry('d', { abstained: true })]),
      [gc('a'), gc('b'), gc('c'), gc('d')],
      fake,
      'm/model',
    );
    expect(doc.cases.map((c) => c.status)).toEqual(['ok', 'ok', 'judge-error']);
    expect(doc.aggregate).toEqual({
      judged: 2,
      errors: 1,
      meanFaithful: 0.5,
      meanMatchesReference: 1,
    });
    expect(fake.prompts).toHaveLength(4);
    expect(fake.prompts[0]?.user).toContain('chunk text');
    expect(fake.prompts[0]?.user).toContain('question a');
    expect(fake.prompts[0]?.user).not.toContain('RETRIEVED CHUNK 2');
  });

  it('only errors gives null means with errors counted', async () => {
    const fake = new FakeJudgeProvider([new JudgeTransportError('http_4xx')]);
    const doc = await judgeRun(run([entry('a', answered())]), [gc('a')], fake, 'm');
    expect(doc.aggregate).toEqual({
      judged: 0,
      errors: 1,
      meanFaithful: null,
      meanMatchesReference: null,
    });
  });
});
