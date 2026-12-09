import { CASE_TYPES, type CaseType, type GoldenCase } from './cases.js';
import type { CaseEntry } from './runner.js';

export interface ResultsInput {
  runId: string;
  golden: { path: string; sha256: string };
  cases: CaseEntry[];
}

export interface AbstentionResult {
  abstained: boolean;
  shouldAbstain: boolean;
  correct: boolean;
  kind: 'correct' | 'falseAnswer' | 'falseAbstention';
}

export interface CitationResult {
  passed: boolean;
  /** Cited chunk ids that do not appear in `retrieved`. */
  missingChunkIds: string[];
  /** True when an expected source was required and none was cited. */
  noExpectedSource: boolean;
}

export interface MentionResult {
  score: number;
  matched: number;
  total: number;
}

export interface CaseScore {
  caseId: string;
  type: CaseType;
  scored: boolean;
  unscoredReason?: string;
  abstention?: AbstentionResult;
  citation?: CitationResult;
  mentions?: MentionResult;
}

export interface RateCount {
  count: number;
  rate: number | null;
  caseIds: string[];
}

export interface Group {
  scored: number;
  unscored: number;
  abstention: {
    correct: number;
    accuracy: number | null;
    shouldAbstain: number;
    falseAnswers: RateCount;
    shouldAnswer: number;
    falseAbstentions: RateCount;
  };
  citation: { checked: number; passed: number; rate: number | null };
  mentions: { applicable: number; mean: number | null };
}

export interface ScoresDoc {
  runId: string;
  golden: { path: string; sha256: string };
  generation: {
    overall: Group;
    byType: Record<CaseType, Group>;
    cases: CaseScore[];
    unscored: {
      count: number;
      byType: Record<CaseType, number>;
      cases: { caseId: string; type: CaseType; reason: string }[];
    };
  };
}

/**
 * Whether a cited chunk id belongs to an expected source: an exact match, or
 * the text before the first `#` equals the source. The chunk id format of the
 * target is unverified, so the mapping lives only here.
 */
export function chunkMatchesSource(chunkId: string, source: string): boolean {
  if (chunkId === source) return true;
  const hash = chunkId.indexOf('#');
  return hash >= 0 && chunkId.slice(0, hash) === source;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Returns the chunk ids, or undefined if the value is not an array of {chunkId: string}. */
function chunkIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids: string[] = [];
  for (const entry of value as unknown[]) {
    if (!isRecord(entry) || typeof entry.chunkId !== 'string') return undefined;
    ids.push(entry.chunkId);
  }
  return ids;
}

const ratio = (num: number, den: number): number | null => (den === 0 ? null : num / den);

function scoreCase(entry: CaseEntry, golden: GoldenCase): CaseScore {
  const base = { caseId: golden.id, type: golden.type };
  const unscored = (reason: string): CaseScore => ({ ...base, scored: false, unscoredReason: reason });

  if (entry.status !== 'ok') return unscored(`status_${entry.status}`);
  if (!isRecord(entry.body)) return unscored('body_not_object');
  const body = entry.body;
  if (typeof body.abstained !== 'boolean') return unscored('abstained_not_boolean');

  const abstained = body.abstained;
  const correct = abstained === golden.shouldAbstain;
  const abstention: AbstentionResult = {
    abstained,
    shouldAbstain: golden.shouldAbstain,
    correct,
    kind: correct ? 'correct' : abstained ? 'falseAbstention' : 'falseAnswer',
  };
  if (abstained) return { ...base, scored: true, abstention };

  const cited = chunkIds(body.citations);
  const retrieved = chunkIds(body.retrieved);
  if (!cited || !retrieved) return unscored('invalid_chunk_shape');
  if (typeof body.answer !== 'string') return unscored('answer_not_string');

  const retrievedSet = new Set(retrieved);
  const missingChunkIds = cited.filter((id) => !retrievedSet.has(id));
  const needsSource = !golden.shouldAbstain && golden.expectedSources.length > 0;
  const noExpectedSource =
    needsSource &&
    !cited.some((id) => golden.expectedSources.some((src) => chunkMatchesSource(id, src)));
  const citation: CitationResult = {
    passed: missingChunkIds.length === 0 && !noExpectedSource,
    missingChunkIds,
    noExpectedSource,
  };

  const result: CaseScore = { ...base, scored: true, abstention, citation };
  if (golden.mustMention.length > 0) {
    const answer = body.answer.toLowerCase();
    const matched = golden.mustMention.filter((m) => answer.includes(m.toLowerCase())).length;
    result.mentions = {
      score: matched / golden.mustMention.length,
      matched,
      total: golden.mustMention.length,
    };
  }
  return result;
}

function buildGroup(cases: CaseScore[]): Group {
  const scored = cases.filter((c) => c.scored);
  const abst = scored.flatMap((c) => (c.abstention ? [{ id: c.caseId, a: c.abstention }] : []));
  const correct = abst.filter((x) => x.a.correct).length;
  const shouldAbstain = abst.filter((x) => x.a.shouldAbstain).length;
  const shouldAnswer = abst.length - shouldAbstain;
  const falseAnswerIds = abst.filter((x) => x.a.kind === 'falseAnswer').map((x) => x.id);
  const falseAbstentionIds = abst.filter((x) => x.a.kind === 'falseAbstention').map((x) => x.id);

  const citations = scored.flatMap((c) => (c.citation ? [c.citation] : []));
  const passed = citations.filter((c) => c.passed).length;
  const mentions = scored.flatMap((c) => (c.mentions ? [c.mentions.score] : []));
  const mentionSum = mentions.reduce((s, v) => s + v, 0);

  return {
    scored: scored.length,
    unscored: cases.length - scored.length,
    abstention: {
      correct,
      accuracy: ratio(correct, abst.length),
      shouldAbstain,
      falseAnswers: {
        count: falseAnswerIds.length,
        rate: ratio(falseAnswerIds.length, shouldAbstain),
        caseIds: falseAnswerIds,
      },
      shouldAnswer,
      falseAbstentions: {
        count: falseAbstentionIds.length,
        rate: ratio(falseAbstentionIds.length, shouldAnswer),
        caseIds: falseAbstentionIds,
      },
    },
    citation: { checked: citations.length, passed, rate: ratio(passed, citations.length) },
    mentions: { applicable: mentions.length, mean: ratio(mentionSum, mentions.length) },
  };
}

/**
 * Pure scoring of one run. Results entries whose id is not in `goldenCases`
 * are skipped; the caller is expected to reject those before scoring.
 */
export function scoreRun(results: ResultsInput, goldenCases: GoldenCase[]): ScoresDoc {
  const byId = new Map(goldenCases.map((g) => [g.id, g]));
  const cases: CaseScore[] = [];
  for (const entry of results.cases) {
    const golden = byId.get(entry.caseId);
    if (golden) cases.push(scoreCase(entry, golden));
  }

  const byType = {} as Record<CaseType, Group>;
  const unscoredByType = {} as Record<CaseType, number>;
  for (const t of CASE_TYPES) {
    byType[t] = buildGroup(cases.filter((c) => c.type === t));
    unscoredByType[t] = byType[t].unscored;
  }

  const unscoredCases = cases
    .filter((c) => !c.scored)
    .map((c) => ({ caseId: c.caseId, type: c.type, reason: c.unscoredReason ?? 'unknown' }));

  return {
    runId: results.runId,
    golden: { path: results.golden.path, sha256: results.golden.sha256 },
    generation: {
      overall: buildGroup(cases),
      byType,
      cases,
      unscored: { count: unscoredCases.length, byType: unscoredByType, cases: unscoredCases },
    },
  };
}
