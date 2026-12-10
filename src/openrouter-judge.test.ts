import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { JudgePrompt } from './judge.js';
import { JudgeTransportError, OpenRouterJudgeProvider } from './openrouter-judge.js';
import { startStub, type StubServer } from './test-support/stub-server.js';

const KEY = 'sk-or-test-SECRET-123';
const prompt: JudgePrompt = { system: 'sys', user: 'user text' };
const VERDICT = '{"faithful":true,"matchesReference":true,"reason":"ok"}';

const ok = (res: ServerResponse): void => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { content: VERDICT } }] }));
};
const status = (res: ServerResponse, code: number): void => {
  res.writeHead(code);
  res.end('upstream says ' + KEY);
};

let stub: StubServer | undefined;
afterEach(async () => {
  await stub?.close();
  stub = undefined;
});

const make = (s: StubServer, timeoutMs?: number): OpenRouterJudgeProvider =>
  new OpenRouterJudgeProvider({
    apiKey: KEY,
    model: 'judge/model',
    baseUrl: s.url,
    sleep: () => Promise.resolve(),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });

async function caught(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (err) {
    return err;
  }
  throw new Error('expected rejection');
}

describe('OpenRouterJudgeProvider', () => {
  it.each([429, 500, 503])('retries once on %i then succeeds with exactly 2 requests', async (code) => {
    let n = 0;
    stub = await startStub((_req, res) => {
      n++;
      if (n === 1) status(res, code);
      else ok(res);
    });
    await expect(make(stub).complete(prompt)).resolves.toBe(VERDICT);
    expect(stub.requests()).toHaveLength(2);
  });

  it.each([
    [429, 'rate_limited'],
    [502, 'http_5xx'],
  ])('two %i failures throw category %s', async (code, category) => {
    stub = await startStub((_req, res) => {
      status(res, code);
    });
    const err = await caught(make(stub).complete(prompt));
    expect(err).toBeInstanceOf(JudgeTransportError);
    expect((err as JudgeTransportError).category).toBe(category);
    expect(stub.requests()).toHaveLength(2);
  });

  it('does not retry a 400', async () => {
    stub = await startStub((_req, res) => {
      status(res, 400);
    });
    const err = await caught(make(stub).complete(prompt));
    expect((err as JudgeTransportError).category).toBe('http_4xx');
    expect(stub.requests()).toHaveLength(1);
  });

  it('treats an aborted slow response as a failed attempt and retries once', async () => {
    let n = 0;
    stub = await startStub((_req, res) => {
      n++;
      if (n === 1) return; // never respond: the attempt times out
      ok(res);
    });
    await expect(make(stub, 50).complete(prompt)).resolves.toBe(VERDICT);
    expect(stub.requests()).toHaveLength(2);
  });

  it('throws a timeout category when both attempts time out', async () => {
    stub = await startStub(() => undefined);
    const err = await caught(make(stub, 50).complete(prompt));
    expect((err as JudgeTransportError).category).toBe('timeout');
    expect(stub.requests()).toHaveLength(2);
  });

  it('reports invalid_output without retry when the envelope is wrong', async () => {
    stub = await startStub((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [] }));
    });
    const err = await caught(make(stub).complete(prompt));
    expect((err as JudgeTransportError).category).toBe('invalid_output');
    expect(stub.requests()).toHaveLength(1);
  });

  it('sends the key only in the Authorization header and never in errors, URL or body', async () => {
    const urls: string[] = [];
    const auth: (string | undefined)[] = [];
    stub = await startStub((req: IncomingMessage, res) => {
      urls.push(req.url ?? '');
      auth.push(req.headers.authorization);
      status(res, 500);
    });
    const err = await caught(make(stub).complete(prompt));
    expect(auth).toEqual([`Bearer ${KEY}`, `Bearer ${KEY}`]);
    expect(urls.join('')).not.toContain(KEY);
    expect(stub.requests().join('')).not.toContain(KEY);
    const e = err as Error;
    expect(`${e.name} ${e.message} ${e.stack ?? ''} ${JSON.stringify(e)}`).not.toContain(KEY);
    expect(e.cause).toBeUndefined();
  });

  it('sends model and both prompt parts in the body', async () => {
    stub = await startStub((_req, res) => {
      ok(res);
    });
    await make(stub).complete(prompt);
    const body = JSON.parse(stub.requests()[0] ?? '') as {
      model: string;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe('judge/model');
    expect(body.messages).toEqual([
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'user text' },
    ]);
  });

  it('categorises a network failure without leaking the cause', async () => {
    const provider = new OpenRouterJudgeProvider({
      apiKey: KEY,
      model: 'm',
      sleep: () => Promise.resolve(),
      fetchFn: () => Promise.reject(new Error(`connect failed with ${KEY}`)),
    });
    const err = await caught(provider.complete(prompt));
    expect((err as JudgeTransportError).category).toBe('network');
    expect((err as Error).message).not.toContain(KEY);
  });
});
