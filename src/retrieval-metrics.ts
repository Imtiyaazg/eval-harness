import type { CaseType } from './cases.js';

export type CaseStatus = 'scored' | 'skipped' | 'error';

/** One case ready to score: the golden expectations joined with the run outcome. */
export interface ScoreInput {
  id: string;
  type: CaseType;
  /** Run outcome of the target call. */
  outcome: 'ok' | 'error';
  expectedSources: readonly string[];
  /** `retrieved[].source` values in rank order. Ignored when the outcome is error. */
  retrieved: readonly string[];
}

export interface CaseScore {
  id: string;
  type: CaseType;
  status: CaseStatus;
  hit1: number | null;
  hit3: number | null;
  hit5: number | null;
  rr: number | null;
  /** Null unless scored and multi-chunk. */
  recall: number | null;
}

export interface Group {
  scored: number;
  skipped: number;
  errors: number;
  meanHit1: number | null;
  meanHit3: number | null;
  meanHit5: number | null;
  meanMrr: number | null;
  meanRecall: number | null;
  recallCases: number;
}

export interface ScoresReport {
  runDir: string;
  goldenPath: string;
  cases: CaseScore[];
  overall: Group;
  byType: Record<string, Group>;
}

export type Aggregates = Pick<ScoresReport, 'cases' | 'overall' | 'byType'>;

const EMPTY: Omit<CaseScore, 'id' | 'type' | 'status'> = {
  hit1: null,
  hit3: null,
  hit5: null,
  rr: null,
  recall: null,
};

/** Exact string equality, 1-based ranks, data only: sources are never interpreted. */
export function scoreCase(input: ScoreInput): CaseScore {
  const base = { id: input.id, type: input.type };
  if (input.outcome === 'error') return { ...base, status: 'error', ...EMPTY };
  if (input.expectedSources.length === 0) return { ...base, status: 'skipped', ...EMPTY };

  const expected = new Set(input.expectedSources);
  const hitAt = (k: number): number =>
    input.retrieved.slice(0, k).some((s) => expected.has(s)) ? 1 : 0;

  const firstIndex = input.retrieved.findIndex((s) => expected.has(s));
  const rr = firstIndex === -1 ? 0 : 1 / (firstIndex + 1);

  let recall: number | null = null;
  if (input.expectedSources.length >= 2) {
    const top5 = new Set(input.retrieved.slice(0, 5));
    let found = 0;
    for (const source of expected) if (top5.has(source)) found += 1;
    recall = found / expected.size;
  }

  return { ...base, status: 'scored', hit1: hitAt(1), hit3: hitAt(3), hit5: hitAt(5), rr, recall };
}

function mean(values: readonly (number | null)[]): number | null {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length === 0) return null;
  return nums.reduce((sum, v) => sum + v, 0) / nums.length;
}

export function aggregateGroup(cases: readonly CaseScore[]): Group {
  const scored = cases.filter((c) => c.status === 'scored');
  const recalls = scored.map((c) => c.recall).filter((r) => r !== null);
  return {
    scored: scored.length,
    skipped: cases.filter((c) => c.status === 'skipped').length,
    errors: cases.filter((c) => c.status === 'error').length,
    meanHit1: mean(scored.map((c) => c.hit1)),
    meanHit3: mean(scored.map((c) => c.hit3)),
    meanHit5: mean(scored.map((c) => c.hit5)),
    meanMrr: mean(scored.map((c) => c.rr)),
    meanRecall: mean(recalls),
    recallCases: recalls.length,
  };
}

/** Scores every input and groups overall and per type (every type present gets an entry). */
export function scoreAll(inputs: readonly ScoreInput[]): Aggregates {
  const cases = inputs.map(scoreCase);
  const types = [...new Set(cases.map((c) => c.type))];
  const byType: Record<string, Group> = {};
  for (const type of types) byType[type] = aggregateGroup(cases.filter((c) => c.type === type));
  return { cases, overall: aggregateGroup(cases), byType };
}
