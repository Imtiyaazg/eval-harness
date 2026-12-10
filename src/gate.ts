/**
 * Pure core of `eval-harness gate`: reads metrics from a parsed `scores.json` and checks them
 * against thresholds. No IO. Document content is data only.
 */

import type { GateConfig } from './gate-config.js';

/** Metric name to value. A null value means the metric is missing. */
export type Metrics = Record<string, number | null>;

export type GateFailure =
  | { kind: 'below-minimum'; metric: string; value: number; limit: number }
  | { kind: 'missing'; metric: string; value: null; limit: number }
  | { kind: 'drop-exceeded'; metric: string; value: number; limit: number; baseline: number; drop: number };

export type GateNote = { kind: 'drop-checks-skipped' } | { kind: 'baseline-not-evaluable'; metric: string };

export interface GateResult {
  failures: GateFailure[];
  notes: GateNote[];
}

/** Tolerance so that 0.8 - 0.7 (0.10000000000000009) still equals an allowed drop of 0.1. */
export const TOLERANCE = 1e-9;

function child(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function at(value: unknown, keys: string[]): unknown {
  let current = value;
  for (const key of keys) current = child(current, key);
  return current;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const HIT_KEY = /^meanHit([1-9][0-9]*)$/;

/**
 * Extracts gateable metrics from a raw `scores.json` value (overall group only).
 * Never throws. Absent, null or non-finite values come back as null.
 */
export function readMetrics(doc: unknown): Metrics {
  const metrics: Metrics = {
    mrr: num(at(doc, ['retrieval', 'overall', 'meanMrr'])),
    abstentionAccuracy: num(at(doc, ['generation', 'overall', 'abstention', 'accuracy'])),
    citationCorrectness: num(at(doc, ['generation', 'overall', 'citation', 'rate'])),
    faithfulness: num(at(doc, ['judge', 'aggregate', 'meanFaithful'])),
  };
  const overall = at(doc, ['retrieval', 'overall']);
  if (typeof overall === 'object' && overall !== null && !Array.isArray(overall)) {
    for (const [key, value] of Object.entries(overall)) {
      const match = HIT_KEY.exec(key);
      if (match) metrics['hit@' + match[1]] = num(value);
    }
  }
  return metrics;
}

function value(metrics: Metrics, name: string): number | null {
  return Object.hasOwn(metrics, name) ? (metrics[name] ?? null) : null;
}

function sortedNames(limits: Record<string, number>): string[] {
  return Object.keys(limits).sort();
}

/**
 * Checks a run against the config. Failures come in a stable order: minimums by metric name,
 * then drops by metric name. Every failure is collected. A metric missing from the run is
 * reported once, even when it is in both maps.
 */
export function evaluateGate(
  config: GateConfig,
  run: Metrics,
  baseline: Metrics | undefined,
): GateResult {
  const failures: GateFailure[] = [];
  const notes: GateNote[] = [];
  const reportedMissing = new Set<string>();

  for (const metric of sortedNames(config.minimums)) {
    const limit = config.minimums[metric] as number;
    const v = value(run, metric);
    if (v === null) {
      failures.push({ kind: 'missing', metric, value: null, limit });
      reportedMissing.add(metric);
    } else if (v < limit - TOLERANCE) {
      failures.push({ kind: 'below-minimum', metric, value: v, limit });
    }
  }

  const drops = sortedNames(config.maxDrops);
  if (baseline === undefined) {
    if (drops.length > 0) notes.push({ kind: 'drop-checks-skipped' });
    return { failures, notes };
  }

  for (const metric of drops) {
    const limit = config.maxDrops[metric] as number;
    const v = value(run, metric);
    if (v === null) {
      if (!reportedMissing.has(metric)) {
        failures.push({ kind: 'missing', metric, value: null, limit });
        reportedMissing.add(metric);
      }
      continue;
    }
    const b = value(baseline, metric);
    if (b === null) {
      notes.push({ kind: 'baseline-not-evaluable', metric });
      continue;
    }
    const drop = b - v;
    if (drop > limit + TOLERANCE) {
      failures.push({ kind: 'drop-exceeded', metric, value: v, limit, baseline: b, drop });
    }
  }
  return { failures, notes };
}
