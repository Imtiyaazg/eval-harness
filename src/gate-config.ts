export interface GateConfig {
  minimums: Record<string, number>;
  maxDrops: Record<string, number>;
}

export type GateConfigResult = { ok: true; config: GateConfig } | { ok: false; error: string };

type Section = 'minimums' | 'maxDrops';

const FIXED_METRICS: ReadonlySet<string> = new Set([
  'mrr',
  'abstentionAccuracy',
  'citationCorrectness',
  'faithfulness',
]);

const HIT_AT_K = /^hit@[1-9][0-9]*$/;
const SAFE_TO_ECHO = /^[A-Za-z0-9@_.-]{1,40}$/;

/** True for mrr, abstentionAccuracy, citationCorrectness, faithfulness and hit@<positive integer>. */
export function isMetricName(name: string): boolean {
  return FIXED_METRICS.has(name) || HIT_AT_K.test(name);
}

/** Config text is echoed only when short and plain, so odd content never reaches the output. */
function describeName(name: string): string {
  return SAFE_TO_ECHO.test(name) ? '"' + name + '"' : '(name not shown)';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

type LimitsResult = { ok: true; limits: Record<string, number> } | { ok: false; error: string };

function parseLimits(section: Section, value: unknown): LimitsResult {
  if (value === undefined) return { ok: true, limits: {} };
  if (!isPlainObject(value)) {
    return { ok: false, error: '"' + section + '" must be an object mapping metric names to numbers' };
  }
  const limits: Record<string, number> = {};
  for (const [name, limit] of Object.entries(value)) {
    if (!isMetricName(name)) {
      return {
        ok: false,
        error:
          'unknown metric ' + describeName(name) + ' in "' + section + '"; expected hit@<positive integer>, ' +
          'mrr, abstentionAccuracy, citationCorrectness or faithfulness',
      };
    }
    const where = 'limit for "' + name + '" in "' + section + '"';
    if (typeof limit !== 'number') {
      return { ok: false, error: where + ' must be a number' };
    }
    if (!Number.isFinite(limit)) {
      return { ok: false, error: where + ' must be a finite number' };
    }
    if (limit < 0 || limit > 1) {
      return { ok: false, error: where + ' must be between 0 and 1' };
    }
    limits[name] = limit;
  }
  return { ok: true, limits };
}

/**
 * Parses and validates thresholds config text:
 * { "minimums": {metric: n}, "maxDrops": {metric: n} }.
 * Pure and never throws. Messages omit the file name; the caller adds it.
 */
export function parseGateConfig(text: string): GateConfigResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'config is not valid JSON' };
  }
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'config top level must be a JSON object' };
  }
  for (const key of Object.keys(raw)) {
    if (key !== 'minimums' && key !== 'maxDrops') {
      return {
        ok: false,
        error: 'unknown top-level key ' + describeName(key) + '; expected "minimums" and/or "maxDrops"',
      };
    }
  }
  const minimums = parseLimits('minimums', raw['minimums']);
  if (!minimums.ok) return minimums;
  const maxDrops = parseLimits('maxDrops', raw['maxDrops']);
  if (!maxDrops.ok) return maxDrops;
  if (Object.keys(minimums.limits).length === 0 && Object.keys(maxDrops.limits).length === 0) {
    return { ok: false, error: 'config must set at least one limit in "minimums" or "maxDrops"' };
  }
  return { ok: true, config: { minimums: minimums.limits, maxDrops: maxDrops.limits } };
}
