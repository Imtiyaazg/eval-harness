import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Run id: `YYYYMMDDTHHMMSSZ-<6 hex chars>` (UTC time plus 3 random bytes). */
export function makeRunId(now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/\.\d{3}Z$/, 'Z').replace(/[-:]/g, '');
  return `${stamp}-${randomBytes(3).toString('hex')}`;
}

/**
 * Creates `outDir` (recursively), then `<outDir>/<runId>` non-recursively so an
 * existing run dir fails instead of being overwritten. Writes `results.json`
 * through a temp file and a rename, so no partial `results.json` is left behind.
 * Returns the path of `results.json`. Throws on any failure.
 */
export async function writeResults(
  outDir: string,
  runId: string,
  doc: unknown,
): Promise<string> {
  await mkdir(outDir, { recursive: true });
  const runDir = join(outDir, runId);
  await mkdir(runDir);

  const finalPath = join(runDir, 'results.json');
  const tmpPath = join(runDir, 'results.json.tmp');
  try {
    const json = JSON.stringify(doc, null, 2);
    await writeFile(tmpPath, `${json}\n`, { flag: 'wx' });
    await rename(tmpPath, finalPath);
  } catch (err) {
    await rm(tmpPath, { force: true });
    throw err;
  }
  return finalPath;
}

/**
 * Writes `<runDir>/scores.json` through a temp file and a rename. An existing
 * `scores.json` is overwritten, so a re-score works. `runDir` must exist.
 * Leaves no temp file on failure. Returns the path of `scores.json`. Throws on any failure.
 */
export async function writeScores(runDir: string, doc: unknown): Promise<string> {
  const finalPath = join(runDir, 'scores.json');
  const tmpPath = join(runDir, 'scores.json.tmp');
  try {
    const json = JSON.stringify(doc, null, 2);
    await writeFile(tmpPath, `${json}\n`);
    await rename(tmpPath, finalPath);
  } catch (err) {
    await rm(tmpPath, { force: true });
    throw err;
  }
  return finalPath;
}
