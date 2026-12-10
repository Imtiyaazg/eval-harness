export interface JudgeConfig {
  model: string;
  apiKey: string;
}

/** Thrown when judge configuration is missing. The message names the variable only, never a value. */
export class JudgeConfigError extends Error {
  readonly variable: string;
  constructor(variable: string) {
    super(`${variable} is required for --judge but is unset or empty`);
    this.name = 'JudgeConfigError';
    this.variable = variable;
  }
}

function required(env: Record<string, string | undefined>, name: string): string {
  const value = env[name];
  if (value === undefined || value.trim() === '') {
    throw new JudgeConfigError(name);
  }
  return value.trim();
}

/**
 * Reads JUDGE_MODEL and OPENROUTER_API_KEY. Neither has a default.
 * JUDGE_MODEL should be from a different model family than the target's.
 */
export function loadJudgeConfig(env: Record<string, string | undefined>): JudgeConfig {
  const model = required(env, 'JUDGE_MODEL');
  const apiKey = required(env, 'OPENROUTER_API_KEY');
  return { model, apiKey };
}

/** Replaces every occurrence of the key in text. */
export function redact(text: string, key: string | undefined): string {
  if (key === undefined || key === '') return text;
  return text.split(key).join('[REDACTED]');
}
