import { parseArgs } from 'node:util';

export interface RunOptions {
  golden: string;
  target: string;
  out: string;
  concurrency: number;
  label: string | null;
}

export type ParseRunArgsResult =
  | { ok: true; options: RunOptions }
  | { ok: false; error: string };

const DEFAULT_OUT = 'runs/';
const DEFAULT_CONCURRENCY = 2;

/**
 * Parses the arguments that follow the `run` subcommand.
 * Returns validated options, or a usage error message. Never throws.
 */
export function parseRunArgs(argv: readonly string[]): ParseRunArgsResult {
  let values: Record<string, string | undefined>;
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        golden: { type: 'string' },
        target: { type: 'string' },
        out: { type: 'string' },
        concurrency: { type: 'string' },
        label: { type: 'string' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  const golden = values.golden;
  if (golden === undefined) {
    return { ok: false, error: '--golden is required' };
  }
  if (golden === '') {
    return { ok: false, error: '--golden must not be empty' };
  }

  const target = values.target;
  if (target === undefined) {
    return { ok: false, error: '--target is required' };
  }
  const targetError = checkTarget(target);
  if (targetError !== null) {
    return { ok: false, error: targetError };
  }

  const out = values.out ?? DEFAULT_OUT;
  if (out === '') {
    return { ok: false, error: '--out must not be empty' };
  }

  let concurrency = DEFAULT_CONCURRENCY;
  if (values.concurrency !== undefined) {
    const raw = values.concurrency;
    if (!/^\d+$/.test(raw)) {
      return { ok: false, error: `--concurrency must be an integer of at least 1, got '${raw}'` };
    }
    concurrency = Number(raw);
    if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
      return { ok: false, error: `--concurrency must be an integer of at least 1, got '${raw}'` };
    }
  }

  return {
    ok: true,
    options: {
      golden,
      target,
      out,
      concurrency,
      label: values.label ?? null,
    },
  };
}

/** Returns an error message when the target is not an http or https URL, otherwise null. */
function checkTarget(target: string): string | null {
  if (target === '') {
    return '--target must not be empty';
  }
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return `--target must be an http or https URL, got '${target}'`;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return `--target must be an http or https URL, got '${target}'`;
  }
  return null;
}
