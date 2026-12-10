/**
 * Pure core of `eval-harness diff`: compares two parsed `scores.json` documents.
 * No IO. The content of the documents is data only.
 */

export interface ScoreCaseView {
  caseId: string;
  type: string;
  scored: boolean;
  unscoredReason?: string;
  abstention?: { correct: boolean };
  citation?: { passed: boolean };
  mentions?: { score: number };
}

export interface MetricGroup {
  retrieval: {
    meanHit1: number | null;
    meanHit3: number | null;
    meanHit5: number | null;
    meanMrr: number | null;
    meanRecall: number | null;
  };
  generation: {
    abstentionAccuracy: number | null;
    citationRate: number | null;
    meanMention: number | null;
  };
}

export interface ParsedScores {
  runId: string;
  sha256: string;
  cases: ScoreCaseView[];
  overall: MetricGroup;
  byType: Record<string, MetricGroup>;
}

export type ParseResult = { ok: true; scores: ParsedScores } | { ok: false; error: string };

export interface RunRef {
  runId: string;
  dir: string;
  sha256: string;
}

export interface CaseRef {
  caseId: string;
  type: string;
}

export interface NotComparable extends CaseRef {
  baselineReason: string | null;
  newReason: string | null;
}

export interface DiffDoc {
  baseline: RunRef;
  new: RunRef;
  forced: boolean;
  counts: {
    regressions: number;
    improvements: number;
    unchanged: number;
    notComparable: number;
    onlyInBaseline: number;
    onlyInNew: number;
  };
  regressions: CaseRef[];
  improvements: CaseRef[];
  notComparable: NotComparable[];
  onlyInBaseline: CaseRef[];
  onlyInNew: CaseRef[];
  deltas: { overall: MetricGroup; byType: Record<string, MetricGroup> };
}

export interface DiffInput {
  scores: ParsedScores;
  dir: string;
}

const RETRIEVAL_KEYS = ['meanHit1', 'meanHit3', 'meanHit5', 'meanMrr', 'meanRecall'] as const;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const nullGroup = (): MetricGroup => ({
  retrieval: { meanHit1: null, meanHit3: null, meanHit5: null, meanMrr: null, meanRecall: null },
  generation: { abstentionAccuracy: null, citationRate: null, meanMention: null },
});

function readGeneration(group: unknown): MetricGroup['generation'] {
  const g = isRecord(group) ? group : {};
  const sub = (k: string): Record<string, unknown> => {
    const v = g[k];
    return isRecord(v) ? v : {};
  };
  return {
    abstentionAccuracy: num(sub('abstention').accuracy),
    citationRate: num(sub('citation').rate),
    meanMention: num(sub('mentions').mean),
  };
}

function readRetrieval(group: unknown): MetricGroup['retrieval'] {
  const g = isRecord(group) ? group : {};
  const out = nullGroup().retrieval;
  for (const k of RETRIEVAL_KEYS) out[k] = num(g[k]);
  return out;
}

function parseCase(raw: unknown): ScoreCaseView | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.caseId !== 'string' || typeof raw.type !== 'string') return null;
  if (typeof raw.scored !== 'boolean') return null;
  const view: ScoreCaseView = { caseId: raw.caseId, type: raw.type, scored: raw.scored };
  if (typeof raw.unscoredReason === 'string') view.unscoredReason = raw.unscoredReason;
  // A present but malformed sub-result is treated as a failure (conservative).
  if (raw.abstention !== undefined && raw.abstention !== null) {
    view.abstention = {
      correct: isRecord(raw.abstention) && raw.abstention.correct === true,
    };
  }
  if (raw.citation !== undefined && raw.citation !== null) {
    view.citation = { passed: isRecord(raw.citation) && raw.citation.passed === true };
  }
  if (raw.mentions !== undefined && raw.mentions !== null) {
    view.mentions = {
      score: isRecord(raw.mentions) && typeof raw.mentions.score === 'number' ? raw.mentions.score : 0,
    };
  }
  return view;
}

/** Checks only the fields diff needs. Returns the typed subset or an error string. */
export function parseScores(input: unknown): ParseResult {
  if (!isRecord(input)) return { ok: false, error: 'not a JSON object' };
  const golden = input.golden;
  if (!isRecord(golden) || typeof golden.sha256 !== 'string') {
    return { ok: false, error: 'missing string golden.sha256' };
  }
  const generation = input.generation;
  if (!isRecord(generation) || !Array.isArray(generation.cases)) {
    return { ok: false, error: 'missing generation.cases array' };
  }
  const cases: ScoreCaseView[] = [];
  const seen = new Set<string>();
  for (const [i, raw] of (generation.cases as unknown[]).entries()) {
    const c = parseCase(raw);
    if (!c) return { ok: false, error: `invalid generation.cases[${i}]` };
    if (seen.has(c.caseId)) return { ok: false, error: `duplicate caseId "${c.caseId}"` };
    seen.add(c.caseId);
    cases.push(c);
  }

  const retrieval = isRecord(input.retrieval) ? input.retrieval : {};
  const genByType = isRecord(generation.byType) ? generation.byType : {};
  const retByType = isRecord(retrieval.byType) ? retrieval.byType : {};
  const byType: Record<string, MetricGroup> = {};
  for (const t of new Set([...Object.keys(genByType), ...Object.keys(retByType)])) {
    byType[t] = { retrieval: readRetrieval(retByType[t]), generation: readGeneration(genByType[t]) };
  }

  return {
    ok: true,
    scores: {
      runId: typeof input.runId === 'string' ? input.runId : '',
      sha256: golden.sha256,
      cases,
      overall: {
        retrieval: readRetrieval(retrieval.overall),
        generation: readGeneration(generation.overall),
      },
      byType,
    },
  };
}

/** A scored case passes when abstention is correct and any citation/mention check passed. */
export function isPassing(c: ScoreCaseView): boolean {
  if (!c.scored) return false;
  if (c.abstention?.correct !== true) return false;
  if (c.citation !== undefined && !c.citation.passed) return false;
  if (c.mentions !== undefined && c.mentions.score !== 1) return false;
  return true;
}

function delta(base: number | null, next: number | null): number | null {
  if (base === null || next === null) return null;
  const d = next - base;
  return d === 0 ? 0 : d; // normalises -0
}

function diffGroup(base: MetricGroup | undefined, next: MetricGroup | undefined): MetricGroup {
  const b = base ?? nullGroup();
  const n = next ?? nullGroup();
  return {
    retrieval: {
      meanHit1: delta(b.retrieval.meanHit1, n.retrieval.meanHit1),
      meanHit3: delta(b.retrieval.meanHit3, n.retrieval.meanHit3),
      meanHit5: delta(b.retrieval.meanHit5, n.retrieval.meanHit5),
      meanMrr: delta(b.retrieval.meanMrr, n.retrieval.meanMrr),
      meanRecall: delta(b.retrieval.meanRecall, n.retrieval.meanRecall),
    },
    generation: {
      abstentionAccuracy: delta(b.generation.abstentionAccuracy, n.generation.abstentionAccuracy),
      citationRate: delta(b.generation.citationRate, n.generation.citationRate),
      meanMention: delta(b.generation.meanMention, n.generation.meanMention),
    },
  };
}

const byCaseId = (a: { caseId: string }, b: { caseId: string }): number =>
  a.caseId < b.caseId ? -1 : a.caseId > b.caseId ? 1 : 0;

export function diffScores(
  baseline: DiffInput,
  next: DiffInput,
  opts: { forced: boolean },
): DiffDoc {
  const baseMap = new Map(baseline.scores.cases.map((c) => [c.caseId, c]));
  const nextMap = new Map(next.scores.cases.map((c) => [c.caseId, c]));

  const regressions: CaseRef[] = [];
  const improvements: CaseRef[] = [];
  const notComparable: NotComparable[] = [];
  const onlyInBaseline: CaseRef[] = [];
  const onlyInNew: CaseRef[] = [];
  let unchanged = 0;

  for (const [id, b] of baseMap) {
    const n = nextMap.get(id);
    if (!n) {
      onlyInBaseline.push({ caseId: id, type: b.type });
      continue;
    }
    const ref = { caseId: id, type: n.type };
    if (!b.scored || !n.scored) {
      notComparable.push({
        ...ref,
        baselineReason: b.scored ? null : (b.unscoredReason ?? 'unknown'),
        newReason: n.scored ? null : (n.unscoredReason ?? 'unknown'),
      });
      continue;
    }
    const bp = isPassing(b);
    const np = isPassing(n);
    if (bp && !np) regressions.push(ref);
    else if (!bp && np) improvements.push(ref);
    else unchanged += 1;
  }
  for (const [id, n] of nextMap) {
    if (!baseMap.has(id)) onlyInNew.push({ caseId: id, type: n.type });
  }

  regressions.sort(byCaseId);
  improvements.sort(byCaseId);
  notComparable.sort(byCaseId);
  onlyInBaseline.sort(byCaseId);
  onlyInNew.sort(byCaseId);

  const types = [
    ...new Set([...Object.keys(baseline.scores.byType), ...Object.keys(next.scores.byType)]),
  ].sort();
  const byType: Record<string, MetricGroup> = {};
  for (const t of types) byType[t] = diffGroup(baseline.scores.byType[t], next.scores.byType[t]);

  return {
    baseline: { runId: baseline.scores.runId, dir: baseline.dir, sha256: baseline.scores.sha256 },
    new: { runId: next.scores.runId, dir: next.dir, sha256: next.scores.sha256 },
    forced: opts.forced,
    counts: {
      regressions: regressions.length,
      improvements: improvements.length,
      unchanged,
      notComparable: notComparable.length,
      onlyInBaseline: onlyInBaseline.length,
      onlyInNew: onlyInNew.length,
    },
    regressions,
    improvements,
    notComparable,
    onlyInBaseline,
    onlyInNew,
    deltas: { overall: diffGroup(baseline.scores.overall, next.scores.overall), byType },
  };
}
