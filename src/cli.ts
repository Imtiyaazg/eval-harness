#!/usr/bin/env node

import { mkdir } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseRunArgs } from './args.js';
import { runDiff } from './diff-command.js';
import { runGate } from './gate-command.js';
import { loadGolden } from './golden.js';
import { DEFAULT_TIMEOUT_MS, runCases, sanitizeTargetUrl } from './runner.js';
import { makeRunId, writeResults } from './results.js';
import { runScore, type ScoreDeps } from './score-command.js';
import { runValidate } from './validate-command.js';

export interface CliIo {
  stdout: { write(text: string): unknown };
  stderr: { write(text: string): unknown };
  /** Per-case timeout in ms; defaults to 60 s. Internal, not a CLI flag. */
  timeoutMs?: number;
  /** Environment for `score --judge`; defaults to `process.env`. */
  env?: Record<string, string | undefined>;
  /** Judge provider factory for `score --judge`; tests inject a fake. */
  createJudgeProvider?: ScoreDeps['createJudgeProvider'];
}

const USAGE =
  'usage: eval-harness run --golden <path> --target <baseUrl> [--out <dir>] [--concurrency <n>] [--label <text>]';

const TOP_USAGE =
  'usage: eval-harness <command>\n\ncommands:\n  run --golden <path> --target <baseUrl>  call the target and store raw results\n  validate <path>  validate a golden case file\n  score <run-dir> [--golden <path>] [--judge]  score a run (retrieval and generation) against the golden set; --judge adds an LLM judge (needs JUDGE_MODEL and OPENROUTER_API_KEY)\n  diff <baselineRunDir> <newRunDir> [--force]  compare two scored runs and write diff.json in the new run directory\n  gate <runDir> --config <thresholds.json> [--baseline <runDir>]  check a scored run against thresholds; exit 0 pass, 1 threshold failure, 2 usage or file error';

/** Runs the CLI and returns the exit code. Never throws. */
export async function main(argv: readonly string[], io: CliIo): Promise<number> {
  const [command, ...rest] = argv;
  if (command === 'validate') {
    return runValidate(rest, {
      out: (s) => io.stdout.write(`${s}\n`),
      err: (s) => io.stderr.write(`${s}\n`),
    });
  }
  if (command === 'score') {
    return runScore(
      rest,
      {
        out: (s) => io.stdout.write(`${s}\n`),
        err: (s) => io.stderr.write(`${s}\n`),
      },
      { env: io.env ?? process.env, createJudgeProvider: io.createJudgeProvider },
    );
  }
  if (command === 'diff') {
    return runDiff(rest, {
      out: (s) => io.stdout.write(`${s}\n`),
      err: (s) => io.stderr.write(`${s}\n`),
    });
  }
  if (command === 'gate') {
    return runGate(rest, {
      out: (s) => io.stdout.write(`${s}\n`),
      err: (s) => io.stderr.write(`${s}\n`),
    });
  }
  if (command !== 'run') {
    io.stderr.write(
      command === undefined
        ? `error: missing subcommand\n${TOP_USAGE}\n`
        : `error: unknown subcommand '${command}'\n${TOP_USAGE}\n`,
    );
    return 2;
  }

  const parsed = parseRunArgs(rest);
  if (!parsed.ok) {
    io.stderr.write(`error: ${parsed.error}\n${USAGE}\n`);
    return 2;
  }
  const { options } = parsed;

  const loaded = await loadGolden(options.golden);
  if (!loaded.ok) {
    io.stderr.write(`error: ${loaded.error}\n`);
    return 1;
  }
  const { golden } = loaded;

  // Fail fast on an unusable output directory, before any HTTP call.
  try {
    await mkdir(options.out, { recursive: true });
  } catch (err) {
    io.stderr.write(
      `error: cannot create output directory '${options.out}': ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return 1;
  }

  const runId = makeRunId();
  const timestamp = new Date().toISOString();
  const cases = await runCases(options.target, golden.cases, {
    concurrency: options.concurrency,
    timeoutMs: io.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });

  const doc = {
    runId,
    timestamp,
    targetUrl: sanitizeTargetUrl(options.target),
    label: options.label,
    golden: { path: options.golden, sha256: golden.sha256 },
    caseCount: golden.cases.length,
    cases,
  };

  try {
    const path = await writeResults(options.out, runId, doc);
    const failed = cases.filter((c) => c.status !== 'ok').length;
    io.stdout.write(`run ${runId}: ${cases.length} cases, ${failed} not ok\nresults: ${path}\n`);
    return 0;
  } catch (err) {
    io.stderr.write(
      `error: cannot write results: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    return 1;
  }
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = await main(process.argv.slice(2), {
    stdout: process.stdout,
    stderr: process.stderr,
  });
}
