import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GATE_USAGE, runGate } from './gate-command.js';

let root: string;
let runDir: string;
let baseDir: string;
let configPath: string;
let out: string[];
let err: string[];
const io = {
  out: (s: string) => void out.push(s),
  err: (s: string) => void err.push(s),
};

interface Overrides {
  hit3?: number;
  mrr?: number;
  abstention?: number;
  citation?: number;
  faithful?: number;
}

/** Illustrative fixture values only; not real thresholds. */
function scoresDoc(o: Overrides = {}) {
  const doc: Record<string, unknown> = {
    retrieval: { overall: { meanHit1: 0.5, meanHit3: o.hit3 ?? 0.9, meanHit5: 1, meanMrr: o.mrr ?? 0.8 } },
    generation: {
      overall: {
        abstention: { accuracy: o.abstention ?? 1 },
        citation: { rate: o.citation ?? 0.9 },
      },
    },
  };
  if (o.faithful !== undefined) doc['judge'] = { aggregate: { meanFaithful: o.faithful } };
  return doc;
}

async function put(dir: string, doc: unknown): Promise<void> {
  await writeFile(join(dir, 'scores.json'), JSON.stringify(doc));
}

async function putConfig(doc: unknown): Promise<void> {
  await writeFile(configPath, typeof doc === 'string' ? doc : JSON.stringify(doc));
}

async function snapshot(dir: string): Promise<Record<string, string>> {
  const snap: Record<string, string> = {};
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    snap[entry.name] = entry.isDirectory() ? '<dir>' : await readFile(join(dir, entry.name), 'utf8');
  }
  return snap;
}

const allOut = (): string => out.join('\n') + '\n' + err.join('\n');

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'gate-cmd-'));
  runDir = join(root, 'run');
  baseDir = join(root, 'base');
  configPath = join(root, 'thresholds.json');
  await mkdir(runDir);
  await mkdir(baseDir);
  out = [];
  err = [];
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('runGate', () => {
  it('S1: exits 0 and says the gate passed when all minimums hold', async () => {
    await put(runDir, scoresDoc());
    await putConfig({ minimums: { 'hit@3': 0.9, mrr: 0.5, abstentionAccuracy: 1, citationCorrectness: 0.5 } });
    const code = await runGate([runDir, '--config', configPath], io);
    expect(code).toBe(0);
    expect(out).toEqual(['gate passed']);
    expect(err).toEqual([]);
  });

  it('S2: exits 1 naming the metric, value and limit; passing metrics are not listed', async () => {
    await put(runDir, scoresDoc({ mrr: 0.421 }));
    await putConfig({ minimums: { mrr: 0.5, 'hit@3': 0.5 } });
    const code = await runGate([runDir, '--config', configPath], io);
    expect(code).toBe(1);
    expect(out).toEqual(['FAIL mrr: 0.4210 < minimum 0.5000']);
    expect(err).toEqual([]);
  });

  it('S3: exits 1 showing baseline, run, drop and allowed drop', async () => {
    await put(baseDir, scoresDoc({ mrr: 0.8 }));
    await put(runDir, scoresDoc({ mrr: 0.65 }));
    await putConfig({ maxDrops: { mrr: 0.1 } });
    const code = await runGate([runDir, '--config', configPath, '--baseline', baseDir], io);
    expect(code).toBe(1);
    expect(out).toEqual(['FAIL mrr: dropped 0.1500 (baseline 0.8000, run 0.6500), allowed drop 0.1000']);
  });

  it('S3: a drop equal to the allowance passes despite floating point error', async () => {
    await put(baseDir, scoresDoc({ mrr: 0.8 }));
    await put(runDir, scoresDoc({ mrr: 0.7 }));
    await putConfig({ maxDrops: { mrr: 0.1 } });
    const code = await runGate(['--baseline', baseDir, runDir, '--config', configPath], io);
    expect(code).toBe(0);
    expect(out).toEqual(['gate passed']);
  });

  describe('S4: invalid config exits 2 with file and problem, no stack trace', () => {
    const cases: [string, unknown, string][] = [
      ['not JSON', '{nope', 'config is not valid JSON'],
      ['unknown metric', { minimums: { recall: 0.5 } }, 'unknown metric "recall"'],
      ['non-numeric limit', { minimums: { mrr: 'high' } }, 'must be a number'],
      ['out-of-range limit', { minimums: { mrr: 1.5 } }, 'must be between 0 and 1'],
      ['empty config', {}, 'at least one limit'],
    ];
    for (const [name, config, problem] of cases) {
      it(name, async () => {
        await put(runDir, scoresDoc());
        await putConfig(config);
        const code = await runGate([runDir, '--config', configPath], io);
        expect(code).toBe(2);
        expect(out).toEqual([]);
        expect(err.join('\n')).toContain(configPath);
        expect(err.join('\n')).toContain(problem);
        expect(allOut()).not.toMatch(/\n\s+at /);
      });
    }

    it('missing config file', async () => {
      await put(runDir, scoresDoc());
      const code = await runGate([runDir, '--config', configPath], io);
      expect(code).toBe(2);
      expect(err.join('\n')).toContain(configPath);
      expect(allOut()).not.toMatch(/\n\s+at /);
    });
  });

  it('S5: a required metric that is absent exits 1 naming it and its limit', async () => {
    await put(runDir, scoresDoc());
    await putConfig({ minimums: { faithfulness: 0.7 } });
    const code = await runGate([runDir, '--config', configPath], io);
    expect(code).toBe(1);
    expect(out).toEqual(['FAIL faithfulness: missing from run (limit 0.7000)']);
  });

  it('S6: an absent metric the config does not mention does not matter', async () => {
    await put(runDir, scoresDoc());
    await putConfig({ minimums: { mrr: 0.5 } });
    expect(await runGate([runDir, '--config', configPath], io)).toBe(0);
    expect(out).toEqual(['gate passed']);
  });

  describe('S7: usage and file errors exit 2', () => {
    it('no arguments', async () => {
      expect(await runGate([], io)).toBe(2);
      expect(err).toContain(GATE_USAGE);
      expect(out).toEqual([]);
    });

    it('missing --config', async () => {
      await put(runDir, scoresDoc());
      expect(await runGate([runDir], io)).toBe(2);
      expect(err).toContain(GATE_USAGE);
    });

    it('missing run directory argument', async () => {
      await putConfig({ minimums: { mrr: 0.5 } });
      expect(await runGate(['--config', configPath], io)).toBe(2);
      expect(err).toContain(GATE_USAGE);
    });

    it('flag without a value, duplicate flag, unknown flag, extra positional', async () => {
      await put(runDir, scoresDoc());
      await putConfig({ minimums: { mrr: 0.5 } });
      for (const args of [
        [runDir, '--config'],
        [runDir, '--config', configPath, '--config', configPath],
        [runDir, '--config', configPath, '--bogus'],
        [runDir, runDir, '--config', configPath],
      ]) {
        err = [];
        expect(await runGate(args, io)).toBe(2);
        expect(err).toContain(GATE_USAGE);
      }
    });

    it('run directory that does not exist', async () => {
      await putConfig({ minimums: { mrr: 0.5 } });
      const missing = join(root, 'nope');
      expect(await runGate([missing, '--config', configPath], io)).toBe(2);
      expect(err.join('\n')).toContain(join(missing, 'scores.json'));
      expect(allOut()).not.toMatch(/\n\s+at /);
    });

    it('run scores.json that is not valid JSON', async () => {
      await writeFile(join(runDir, 'scores.json'), '{broken');
      await putConfig({ minimums: { mrr: 0.5 } });
      expect(await runGate([runDir, '--config', configPath], io)).toBe(2);
      expect(err.join('\n')).toContain('not valid JSON');
    });

    it('baseline directory without scores.json', async () => {
      await put(runDir, scoresDoc());
      await putConfig({ maxDrops: { mrr: 0.1 } });
      const missing = join(root, 'nobase');
      expect(await runGate([runDir, '--config', configPath, '--baseline', missing], io)).toBe(2);
      expect(err.join('\n')).toContain(join(missing, 'scores.json'));
    });

    it('exit 2 beats exit 1: a failing run with an unreadable baseline prints no failures', async () => {
      await put(runDir, scoresDoc({ mrr: 0.1 }));
      await putConfig({ minimums: { mrr: 0.5 }, maxDrops: { mrr: 0.1 } });
      const code = await runGate([runDir, '--config', configPath, '--baseline', join(root, 'nobase')], io);
      expect(code).toBe(2);
      expect(out).toEqual([]);
    });
  });

  it('S8: skips drop checks with a note, still checks minimums', async () => {
    await put(runDir, scoresDoc({ mrr: 0.3 }));
    await putConfig({ minimums: { mrr: 0.5 }, maxDrops: { mrr: 0.1 } });
    const code = await runGate([runDir, '--config', configPath], io);
    expect(code).toBe(1);
    expect(out).toEqual(['FAIL mrr: 0.3000 < minimum 0.5000', 'note: drop checks skipped (no --baseline given)']);
  });

  it('S8: passes with the skipped note when minimums hold', async () => {
    await put(runDir, scoresDoc());
    await putConfig({ maxDrops: { mrr: 0.1 } });
    expect(await runGate([runDir, '--config', configPath], io)).toBe(0);
    expect(out).toEqual(['gate passed', 'note: drop checks skipped (no --baseline given)']);
  });

  it('notes a metric missing only from the baseline without failing', async () => {
    await put(baseDir, scoresDoc());
    await put(runDir, scoresDoc({ faithful: 0.9 }));
    await putConfig({ maxDrops: { faithfulness: 0.1 } });
    expect(await runGate([runDir, '--config', configPath, '--baseline', baseDir], io)).toBe(0);
    expect(out).toEqual(['gate passed', 'note: faithfulness: drop check not evaluable (missing from baseline)']);
  });

  it('S9: lists every failure', async () => {
    await put(baseDir, scoresDoc({ citation: 0.95 }));
    await put(runDir, scoresDoc({ mrr: 0.2, hit3: 0.4, citation: 0.5 }));
    await putConfig({
      minimums: { mrr: 0.5, 'hit@3': 0.8, faithfulness: 0.7 },
      maxDrops: { citationCorrectness: 0.1 },
    });
    const code = await runGate([runDir, '--config', configPath, '--baseline', baseDir], io);
    expect(code).toBe(1);
    expect(out).toEqual([
      'FAIL faithfulness: missing from run (limit 0.7000)',
      'FAIL hit@3: 0.4000 < minimum 0.8000',
      'FAIL mrr: 0.2000 < minimum 0.5000',
      'FAIL citationCorrectness: dropped 0.4500 (baseline 0.9500, run 0.5000), allowed drop 0.1000',
    ]);
  });

  it('writes no files and does not change inputs', async () => {
    await put(runDir, scoresDoc({ mrr: 0.1 }));
    await put(baseDir, scoresDoc());
    await putConfig({ minimums: { mrr: 0.5 }, maxDrops: { mrr: 0.1 } });
    const before = [await snapshot(root), await snapshot(runDir), await snapshot(baseDir)];
    await runGate([runDir, '--config', configPath, '--baseline', baseDir], io);
    await runGate([runDir, '--config', join(root, 'none.json')], io);
    expect([await snapshot(root), await snapshot(runDir), await snapshot(baseDir)]).toEqual(before);
  });
});
