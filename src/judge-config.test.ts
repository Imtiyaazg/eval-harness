import { describe, expect, it } from 'vitest';
import { JudgeConfigError, loadJudgeConfig, redact } from './judge-config.js';

const KEY = 'sk-or-secret-123';

describe('loadJudgeConfig', () => {
  it('returns the model and key when both are set', () => {
    expect(loadJudgeConfig({ JUDGE_MODEL: 'm/x', OPENROUTER_API_KEY: KEY })).toEqual({
      model: 'm/x',
      apiKey: KEY,
    });
  });

  it('names JUDGE_MODEL when unset or empty', () => {
    for (const v of [undefined, '', '   ']) {
      expect(() => loadJudgeConfig({ JUDGE_MODEL: v, OPENROUTER_API_KEY: KEY })).toThrow(
        JudgeConfigError,
      );
      expect(() => loadJudgeConfig({ JUDGE_MODEL: v, OPENROUTER_API_KEY: KEY })).toThrow(
        /JUDGE_MODEL/,
      );
    }
  });

  it('names OPENROUTER_API_KEY when unset or empty, never a value', () => {
    for (const v of [undefined, '', '  ']) {
      let message = '';
      try {
        loadJudgeConfig({ JUDGE_MODEL: 'm/secret-model', OPENROUTER_API_KEY: v });
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).toMatch(/OPENROUTER_API_KEY/);
      expect(message).not.toContain('m/secret-model');
    }
  });

  it('never includes the key value in an error about the model', () => {
    let message = '';
    try {
      loadJudgeConfig({ OPENROUTER_API_KEY: KEY });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/JUDGE_MODEL/);
    expect(message).not.toContain(KEY);
  });
});

describe('redact', () => {
  it('removes every occurrence of the key', () => {
    const out = redact(`a ${KEY} b ${KEY}\nBearer ${KEY}`, KEY);
    expect(out).not.toContain(KEY);
    expect(out).toContain('[REDACTED]');
  });

  it('handles regex metacharacters in the key', () => {
    const key = 'a.b*c+(d)';
    expect(redact(`x ${key} y aXb`, key)).toBe('x [REDACTED] y aXb');
  });

  it('leaves text unchanged for an empty or missing key', () => {
    expect(redact('hello', '')).toBe('hello');
    expect(redact('hello', undefined)).toBe('hello');
  });
});
