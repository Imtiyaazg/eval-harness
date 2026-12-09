import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export interface GoldenCase {
  id: string;
  question: string;
}

export interface GoldenFile {
  sha256: string;
  cases: GoldenCase[];
}

export type LoadGoldenResult =
  | { ok: true; golden: GoldenFile }
  | { ok: false; error: string };

/**
 * Reads a JSONL golden file once as bytes, hashes those exact bytes, and parses
 * each non-blank line into `{id, question}`. Other fields are ignored.
 * Returns a line-numbered error message on any problem. Never throws.
 */
export async function loadGolden(path: string): Promise<LoadGoldenResult> {
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `cannot read golden file '${path}': ${reason}` };
  }

  const sha256 = createHash('sha256').update(bytes).digest('hex');

  let text: string;
  try {
    // Default options strip a leading UTF-8 BOM from the text; the hash above still covers it.
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: `golden file '${path}' is not valid UTF-8` };
  }

  const cases: GoldenCase[] = [];
  const firstLineOf = new Map<string, number>();
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const line = (lines[i] ?? '').replace(/\r$/, '');
    if (line.trim() === '') continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return { ok: false, error: `golden file '${path}' line ${lineNo}: malformed JSON` };
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false, error: `golden file '${path}' line ${lineNo}: expected a JSON object` };
    }
    const record = parsed as Record<string, unknown>;
    const id = record.id;
    if (typeof id !== 'string' || id === '') {
      return {
        ok: false,
        error: `golden file '${path}' line ${lineNo}: missing or empty string 'id'`,
      };
    }
    const question = record.question;
    if (typeof question !== 'string' || question === '') {
      return {
        ok: false,
        error: `golden file '${path}' line ${lineNo}: missing or empty string 'question'`,
      };
    }
    const first = firstLineOf.get(id);
    if (first !== undefined) {
      return {
        ok: false,
        error: `golden file '${path}' line ${lineNo}: duplicate id '${id}' (first seen on line ${first})`,
      };
    }
    firstLineOf.set(id, lineNo);
    cases.push({ id, question });
  }

  if (cases.length === 0) {
    return { ok: false, error: `golden file '${path}' contains no cases` };
  }
  return { ok: true, golden: { sha256, cases } };
}
