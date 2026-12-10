import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseGateConfig, type GateConfig } from './gate-config.js';
import { evaluateGate, readMetrics, type GateFailure, type GateNote, type Metrics } from './gate.js';

export interface GateIo {
  out(s: string): void;
  err(s: string): void;
}

export const GATE_USAGE = 'usage: eval-harness gate <runDir> --config <thresholds.json> [--baseline <runDir>]';

interface GateArgs {
  runDir: string;
  configPath: string;
  baselineDir: string | undefined;
}

function parseArgs(args: string[]): GateArgs | undefined {
  const dirs: string[] = [];
  let configPath: string | undefined;
  let baselineDir: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === '--config' || a === '--baseline') {
      const v = args[i + 1];
      if (v === undefined || v === '' || v.startsWith('--')) return undefined;
      i++;
      if (a === '--config') {
        if (configPath !== undefined) return undefined;
        configPath = v;
      } else {
        if (baselineDir !== undefined) return undefined;
        baselineDir = v;
      }
    } else if (a === '' || a.startsWith('--')) {
      return undefined;
    } else {
      dirs.push(a);
    }
  }
  if (dirs.length !== 1 || configPath === undefined) return undefined;
  return { runDir: dirs[0] as string, configPath, baselineDir };
}

const reason = (e: unknown): string => {
  const code = (e as NodeJS.ErrnoException).code;
  return code ?? (e instanceof Error ? e.message : 'unknown error');
};

const stripBom = (t: string): string => (t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);

type Loaded<T> = { ok: true; value: T } | { ok: false; error: string };

async function loadConfig(path: string): Promise<Loaded<GateConfig>> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    return { ok: false, error: `error: cannot read config "${path}": ${reason(e)}` };
  }
  const parsed = parseGateConfig(stripBom(text));
  if (!parsed.ok) return { ok: false, error: `error: invalid config "${path}": ${parsed.error}` };
  return { ok: true, value: parsed.config };
}

async function loadMetrics(dir: string): Promise<Loaded<Metrics>> {
  const path = join(dir, 'scores.json');
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (e) {
    return { ok: false, error: `error: cannot read scores file "${path}": ${reason(e)}` };
  }
  let doc: unknown;
  try {
    doc = JSON.parse(stripBom(text));
  } catch {
    return { ok: false, error: `error: scores file "${path}" is not valid JSON` };
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc)) {
    return { ok: false, error: `error: scores file "${path}" must contain a JSON object` };
  }
  return { ok: true, value: readMetrics(doc) };
}

const f4 = (n: number): string => n.toFixed(4);

function failureLine(f: GateFailure): string {
  switch (f.kind) {
    case 'below-minimum':
      return `FAIL ${f.metric}: ${f4(f.value)} < minimum ${f4(f.limit)}`;
    case 'missing':
      return `FAIL ${f.metric}: missing from run (limit ${f4(f.limit)})`;
    case 'drop-exceeded':
      return `FAIL ${f.metric}: dropped ${f4(f.drop)} (baseline ${f4(f.baseline)}, run ${f4(f.value)}), allowed drop ${f4(f.limit)}`;
  }
}

function noteLine(n: GateNote): string {
  return n.kind === 'drop-checks-skipped'
    ? 'note: drop checks skipped (no --baseline given)'
    : `note: ${n.metric}: drop check not evaluable (missing from baseline)`;
}

/**
 * Gates a scored run against a thresholds config. Returns 0 when every limit holds, 1 when any
 * limit fails, 2 for usage or file errors. The gate deliberately differs from `score` and `diff`,
 * which use 1 for file errors: CI must tell a tool error (2) from a quality failure (1).
 * Reads only; never writes files and never throws.
 */
export async function runGate(args: string[], io: GateIo): Promise<number> {
  try {
    const parsed = parseArgs(args);
    if (!parsed) {
      io.err('error: invalid arguments');
      io.err(GATE_USAGE);
      return 2;
    }
    // Read and validate every input before evaluating, so a file error never yields a partial report.
    const config = await loadConfig(parsed.configPath);
    if (!config.ok) {
      io.err(config.error);
      return 2;
    }
    const run = await loadMetrics(parsed.runDir);
    if (!run.ok) {
      io.err(run.error);
      return 2;
    }
    let baseline: Metrics | undefined;
    if (parsed.baselineDir !== undefined) {
      const b = await loadMetrics(parsed.baselineDir);
      if (!b.ok) {
        io.err(b.error);
        return 2;
      }
      baseline = b.value;
    }

    const result = evaluateGate(config.value, run.value, baseline);
    if (result.failures.length === 0) {
      io.out('gate passed');
    } else {
      for (const f of result.failures) io.out(failureLine(f));
    }
    for (const n of result.notes) io.out(noteLine(n));
    return result.failures.length === 0 ? 0 : 1;
  } catch (e) {
    io.err(`error: unexpected failure: ${reason(e)}`);
    return 2;
  }
}
