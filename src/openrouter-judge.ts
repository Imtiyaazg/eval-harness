import type { JudgePrompt, JudgeProvider } from './judge.js';
import { redact } from './judge-config.js';

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
export const JUDGE_TIMEOUT_MS = 30_000;

export type JudgeErrorCategory =
  | 'invalid_output'
  | 'http_4xx'
  | 'http_5xx'
  | 'rate_limited'
  | 'timeout'
  | 'network';

/** A failed judge call. Carries a category only: no message text from the network, headers or key. */
export class JudgeTransportError extends Error {
  readonly category: JudgeErrorCategory;
  constructor(category: JudgeErrorCategory) {
    super(`OpenRouter judge call failed: ${category}`);
    this.name = 'JudgeTransportError';
    this.category = category;
  }
}

export interface OpenRouterJudgeOptions {
  apiKey: string;
  model: string;
  fetchFn?: typeof fetch;
  /** Base URL without trailing slash; injectable for the stub server only. */
  baseUrl?: string;
  /** Awaited before the single transport retry. */
  sleep?: (ms: number) => Promise<void>;
  /** Per-attempt timeout; defaults to 30 s. */
  timeoutMs?: number;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const RETRYABLE: ReadonlySet<JudgeErrorCategory> = new Set(['rate_limited', 'http_5xx', 'timeout']);

function isTimeout(err: unknown): boolean {
  return err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
}

/** Judge provider that calls the OpenRouter chat-completions endpoint. */
export class OpenRouterJudgeProvider implements JudgeProvider {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly fetchFn: typeof fetch;
  private readonly baseUrl: string;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly timeoutMs: number;

  constructor(options: OpenRouterJudgeOptions) {
    this.apiKey = options.apiKey;
    this.model = options.model;
    this.fetchFn = options.fetchFn ?? fetch;
    this.baseUrl = (options.baseUrl ?? OPENROUTER_BASE_URL).replace(/\/+$/, '');
    this.sleep = options.sleep ?? defaultSleep;
    this.timeoutMs = options.timeoutMs ?? JUDGE_TIMEOUT_MS;
  }

  async complete(prompt: JudgePrompt): Promise<string> {
    try {
      return await this.attempt(prompt);
    } catch (first) {
      if (!(first instanceof JudgeTransportError) || !RETRYABLE.has(first.category)) {
        throw first;
      }
      await this.sleep(0);
      return await this.attempt(prompt);
    }
  }

  private async attempt(prompt: JudgePrompt): Promise<string> {
    let payload: unknown;
    try {
      const response = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
          ],
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new JudgeTransportError(categoryForStatus(response.status));
      }
      payload = await response.json();
    } catch (err) {
      if (err instanceof JudgeTransportError) throw err;
      if (isTimeout(err)) throw new JudgeTransportError('timeout');
      // Body parse failures are invalid output; everything else is a network failure.
      if (err instanceof SyntaxError) throw new JudgeTransportError('invalid_output');
      throw new JudgeTransportError('network');
    }
    return extractContent(payload, this.apiKey);
  }
}

function categoryForStatus(status: number): JudgeErrorCategory {
  if (status === 429) return 'rate_limited';
  if (status >= 500 && status <= 599) return 'http_5xx';
  return 'http_4xx';
}

/** Only choices[0].message.content as a string is used; anything else is invalid output. */
function extractContent(payload: unknown, apiKey: string): string {
  if (typeof payload === 'object' && payload !== null && 'choices' in payload) {
    const choices = (payload as { choices: unknown }).choices;
    if (Array.isArray(choices) && choices.length > 0) {
      const first: unknown = choices[0];
      if (typeof first === 'object' && first !== null && 'message' in first) {
        const message = (first as { message: unknown }).message;
        if (typeof message === 'object' && message !== null && 'content' in message) {
          const content = (message as { content: unknown }).content;
          if (typeof content === 'string') return redact(content, apiKey);
        }
      }
    }
  }
  throw new JudgeTransportError('invalid_output');
}
