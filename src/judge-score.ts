import type { GoldenCase } from './cases.js';
import type { JudgeInput, JudgeProvider, JudgeVerdict } from './judge.js';
import { buildJudgePrompt } from './judge-prompt.js';
import { JudgeTransportError, type JudgeErrorCategory } from './openrouter-judge.js';
import type { ResultsInput } from './score.js';

export const REASON_MAX_CHARS = 500;

export interface JudgeCaseResult {
  caseId: string;
  status: 'ok' | 'judge-error';
  faithful?: boolean;
  matchesReference?: boolean;
  reason?: string;
  errorCategory?: JudgeErrorCategory;
}

export interface JudgeAggregate {
  judged: number;
  errors: number;
  meanFaithful: number | null;
  meanMatchesReference: number | null;
}

export interface JudgeDoc {
  model: string;
  cases: JudgeCaseResult[];
  aggregate: JudgeAggregate;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Parses raw judge text; returns undefined unless it has the three fields with the right types. */
function parseVerdict(raw: string): JudgeVerdict | undefined {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const { faithful, matchesReference, reason } = value;
  if (typeof faithful !== 'boolean') return undefined;
  if (typeof matchesReference !== 'boolean') return undefined;
  if (typeof reason !== 'string') return undefined;
  return { faithful, matchesReference, reason: reason.slice(0, REASON_MAX_CHARS) };
}

const fail = (caseId: string, errorCategory: JudgeErrorCategory): JudgeCaseResult => ({
  caseId,
  status: 'judge-error',
  errorCategory,
});

/**
 * Judges one case. Invalid output is retried once; a provider error is recorded
 * as judge-error without this retry (transport retries live in the provider).
 * Only a category is recorded, never error text.
 */
export async function judgeCase(
  caseId: string,
  input: JudgeInput,
  provider: JudgeProvider,
): Promise<JudgeCaseResult> {
  const prompt = buildJudgePrompt(input);
  for (let attempt = 0; attempt < 2; attempt++) {
    let raw: string;
    try {
      raw = await provider.complete(prompt);
    } catch (err) {
      if (err instanceof JudgeTransportError) {
        if (err.category === 'invalid_output') continue;
        return fail(caseId, err.category);
      }
      return fail(caseId, 'network');
    }
    const verdict = parseVerdict(raw);
    if (verdict) return { caseId, status: 'ok', ...verdict };
  }
  return fail(caseId, 'invalid_output');
}

/** Chunk texts from body.retrieved[].text; entries without a string text are omitted. */
function retrievedTexts(retrieved: unknown): string[] {
  if (!Array.isArray(retrieved)) return [];
  const texts: string[] = [];
  for (const item of retrieved as unknown[]) {
    if (isRecord(item) && typeof item.text === 'string') texts.push(item.text);
  }
  return texts;
}

const mean = (values: boolean[]): number | null =>
  values.length === 0 ? null : values.filter(Boolean).length / values.length;

/** Judges every answered case (status ok, abstained false, string answer), sequentially. */
export async function judgeRun(
  results: ResultsInput,
  goldenCases: GoldenCase[],
  provider: JudgeProvider,
  model: string,
): Promise<JudgeDoc> {
  const byId = new Map(goldenCases.map((g) => [g.id, g]));
  const cases: JudgeCaseResult[] = [];
  for (const entry of results.cases) {
    const golden = byId.get(entry.caseId);
    if (!golden || entry.status !== 'ok' || !isRecord(entry.body)) continue;
    const body = entry.body;
    if (body.abstained !== false || typeof body.answer !== 'string') continue;
    cases.push(
      await judgeCase(
        golden.id,
        {
          question: golden.question,
          answer: body.answer,
          chunks: retrievedTexts(body.retrieved),
          referenceAnswer: golden.referenceAnswer,
        },
        provider,
      ),
    );
  }
  const ok = cases.filter((c) => c.status === 'ok');
  return {
    model,
    cases,
    aggregate: {
      judged: ok.length,
      errors: cases.length - ok.length,
      meanFaithful: mean(ok.map((c) => c.faithful === true)),
      meanMatchesReference: mean(ok.map((c) => c.matchesReference === true)),
    },
  };
}
