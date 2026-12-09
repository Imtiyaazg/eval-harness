import { afterEach, describe, expect, it } from 'vitest';
import { askUrl, callCase, runCases, sanitizeTargetUrl } from './runner.js';
import { startStub, type StubServer } from './test-support/stub-server.js';

const VALID = { answer: 'a', citations: [], retrieved: [] };
const opts = { timeoutMs: 2000 };
let stub: StubServer | undefined;

afterEach(async () => {
  await stub?.close();
  stub = undefined;
});

function json(res: import('node:http').ServerResponse, status: number, text: string) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(text);
}

describe('urls', () => {
  it('joins /ask after stripping trailing slashes', () => {
    expect(askUrl('http://h:1')).toBe('http://h:1/ask');
    expect(askUrl('http://h:1///')).toBe('http://h:1/ask');
  });
  it('removes userinfo only when present', () => {
    expect(sanitizeTargetUrl('http://u:p@h:1')).toBe('http://h:1/');
    expect(sanitizeTargetUrl('http://h:1')).toBe('http://h:1');
  });
});

describe('callCase', () => {
  it('records ok with body, status and latency, sending the question', async () => {
    stub = await startStub((_req, res) => json(res, 200, JSON.stringify(VALID)));
    const r = await callCase(stub.url, { id: 'c1', question: 'why?' }, opts);
    expect(r).toMatchObject({ caseId: 'c1', status: 'ok', httpStatus: 200, body: VALID });
    expect(r.latencyMs).toBeGreaterThanOrEqual(0);
    expect(r.error).toBeUndefined();
    expect(JSON.parse(stub.requests()[0] ?? '')).toEqual({ question: 'why?' });
  });

  it('records http_error for 500 and for 201', async () => {
    stub = await startStub((_req, res) => json(res, 500, 'boom'));
    const r = await callCase(stub.url, { id: 'c', question: 'q' }, opts);
    expect(r).toMatchObject({ status: 'http_error', httpStatus: 500 });
    expect(r.error).toContain('500');
    expect(r.body).toBeUndefined();
    await stub.close();
    stub = await startStub((_req, res) => json(res, 201, JSON.stringify(VALID)));
    const r2 = await callCase(stub.url, { id: 'c', question: 'q' }, opts);
    expect(r2).toMatchObject({ status: 'http_error', httpStatus: 201 });
  });

  it('records invalid_json for a non-JSON 200', async () => {
    stub = await startStub((_req, res) => json(res, 200, 'not json'));
    const r = await callCase(stub.url, { id: 'c', question: 'q' }, opts);
    expect(r).toMatchObject({ status: 'invalid_json', httpStatus: 200 });
    expect(r.error).toBeTruthy();
  });

  it('records contract_error and keeps the parsed body', async () => {
    for (const bad of [{ answer: 'a' }, { answer: 1, citations: [], retrieved: [] }, [1]]) {
      stub = await startStub((_req, res) => json(res, 200, JSON.stringify(bad)));
      const r = await callCase(stub.url, { id: 'c', question: 'q' }, opts);
      expect(r).toMatchObject({ status: 'contract_error', httpStatus: 200, body: bad });
      await stub.close();
    }
    stub = undefined;
  });

  it('records timeout with a short injected value', async () => {
    stub = await startStub(() => {
      /* never responds */
    });
    const r = await callCase(stub.url, { id: 'c', question: 'q' }, { timeoutMs: 100 });
    expect(r.status).toBe('timeout');
    expect(r.body).toBeUndefined();
    expect(r.latencyMs).toBeGreaterThanOrEqual(90);
  });

  it('records network_error for an unreachable port', async () => {
    const s = await startStub(() => {});
    const url = s.url;
    await s.close();
    const r = await callCase(url, { id: 'c', question: 'q' }, opts);
    expect(r).toMatchObject({ status: 'network_error', httpStatus: null });
    expect(r.error).toBeTruthy();
  });

  it('does not reject when fetch throws a non-Error', async () => {
    const fetchFn = (() => Promise.reject('weird')) as unknown as typeof fetch;
    const r = await callCase('http://h', { id: 'c', question: 'q' }, { ...opts, fetchFn });
    expect(r).toMatchObject({ status: 'network_error', error: 'weird' });
  });
});

describe('runCases', () => {
  const cases = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, question: `q${i}` }));

  it('bounds concurrency to 2 and returns golden order', async () => {
    stub = await startStub((_req, res, body) => {
      const q = (JSON.parse(body) as { question: string }).question;
      // earlier cases finish later, so completion order differs from golden order
      const delay = (6 - Number(q.slice(1))) * 15;
      setTimeout(() => json(res, 200, JSON.stringify({ ...VALID, answer: q })), delay);
    });
    const results = await runCases(stub.url, cases, { ...opts, concurrency: 2 });
    expect(stub.peakInFlight()).toBe(2);
    expect(results.map((r) => r.caseId)).toEqual(cases.map((c) => c.id));
    expect(results.every((r) => r.status === 'ok')).toBe(true);
    expect(results.map((r) => (r.body as { answer: string }).answer)).toEqual(
      cases.map((c) => c.question),
    );
  });

  it('continues past failures and timeouts without rejecting', async () => {
    stub = await startStub((_req, res, body) => {
      const q = (JSON.parse(body) as { question: string }).question;
      if (q === 'q1') return json(res, 500, 'x');
      if (q === 'q2') return; // hang
      json(res, 200, JSON.stringify(VALID));
    });
    const results = await runCases(stub.url, cases, { timeoutMs: 100, concurrency: 2 });
    expect(results.map((r) => r.status)).toEqual([
      'ok',
      'http_error',
      'timeout',
      'ok',
      'ok',
      'ok',
    ]);
  });

  it('records every case as network_error when the target is unreachable', async () => {
    const s = await startStub(() => {});
    const url = s.url;
    await s.close();
    const results = await runCases(url, cases, { ...opts, concurrency: 2 });
    expect(results).toHaveLength(6);
    expect(results.every((r) => r.status === 'network_error')).toBe(true);
  });

  it('returns an empty array for no cases', async () => {
    expect(await runCases('http://h', [], { ...opts, concurrency: 2 })).toEqual([]);
  });
});
