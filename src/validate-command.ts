import * as fs from 'node:fs';
import { CASE_TYPES, parseCases } from './cases.js';

export interface Io {
  out(s: string): void;
  err(s: string): void;
}

export type ReadFile = (path: string, encoding: 'utf8') => string;

export const USAGE = 'usage: eval-harness validate <path>';

/** Returns 0 on success, 1 for validation errors or an unreadable file, 2 for a usage error. */
export function runValidate(
  args: string[],
  io: Io,
  readFile: ReadFile = fs.readFileSync as ReadFile,
): number {
  const path = args[0];
  if (path === undefined || path === '' || args.length > 1) {
    io.err(USAGE);
    return 2;
  }

  let text: string;
  try {
    text = readFile(path, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    const reason = code ?? (e instanceof Error ? e.message : 'unknown error');
    io.err(`error: cannot read file "${path}": ${reason}`);
    return 1;
  }

  const { cases, errors } = parseCases(text);
  if (errors.length > 0) {
    for (const { line, message } of errors) {
      io.err(line > 0 ? `line ${line}: ${message}` : message);
    }
    io.err(`${errors.length} error(s)`);
    return 1;
  }

  const counts = new Map<string, number>(CASE_TYPES.map((t) => [t, 0]));
  for (const c of cases) counts.set(c.type, (counts.get(c.type) ?? 0) + 1);
  for (const [type, n] of counts) io.out(`${type}: ${n}`);
  io.out(`total: ${cases.length}`);
  return 0;
}
