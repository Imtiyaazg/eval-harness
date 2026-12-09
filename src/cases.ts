export const CASE_TYPES = ['single-chunk', 'multi-chunk', 'unanswerable', 'ambiguous'] as const;

export type CaseType = (typeof CASE_TYPES)[number];

export interface GoldenCase {
  id: string;
  type: CaseType;
  question: string;
  expectedSources: string[];
  referenceAnswer: string | null;
  mustMention: string[];
  shouldAbstain: boolean;
}

export interface CaseError {
  /** Physical 1-based line number; 0 when the error is not tied to a line. */
  line: number;
  message: string;
}

export interface ParseResult {
  cases: GoldenCase[];
  errors: CaseError[];
}

const CATEGORY_TO_TYPE: Record<string, CaseType> = {
  'single-doc': 'single-chunk',
  'multi-doc': 'multi-chunk',
  unanswerable: 'unanswerable',
  tricky: 'ambiguous',
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === 'string');

const isCaseType = (value: unknown): value is CaseType =>
  typeof value === 'string' && (CASE_TYPES as readonly string[]).includes(value);

const has = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

function resolveType(obj: Record<string, unknown>, fail: (m: string) => void): CaseType | undefined {
  let fromType: CaseType | undefined;
  let fromCategory: CaseType | undefined;
  let bad = false;

  if (has(obj, 'type')) {
    if (isCaseType(obj.type)) {
      fromType = obj.type;
    } else {
      bad = true;
      fail(`type must be one of ${CASE_TYPES.join(', ')}`);
    }
  }
  if (has(obj, 'category')) {
    const mapped =
      typeof obj.category === 'string' && has(CATEGORY_TO_TYPE, obj.category)
        ? CATEGORY_TO_TYPE[obj.category]
        : undefined;
    if (mapped) {
      fromCategory = mapped;
    } else {
      bad = true;
      fail(`category must be one of ${Object.keys(CATEGORY_TO_TYPE).join(', ')}`);
    }
  }
  if (fromType && fromCategory && fromType !== fromCategory) {
    fail(`type "${fromType}" and category map to different types`);
    return undefined;
  }
  if (!has(obj, 'type') && !has(obj, 'category')) {
    fail('type is required');
    return undefined;
  }
  return bad ? undefined : (fromType ?? fromCategory);
}

export function parseCases(text: string): ParseResult {
  const cases: GoldenCase[] = [];
  const errors: CaseError[] = [];
  const firstSeen = new Map<string, number>();
  let sawContent = false;

  const raw = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = raw.split('\n');

  lines.forEach((rawLine, index) => {
    const line = index + 1;
    const content = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (content.trim() === '') return;
    sawContent = true;

    let lineErrors = 0;
    const fail = (message: string): void => {
      lineErrors += 1;
      errors.push({ line, message });
    };

    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (e) {
      fail(`invalid JSON: ${e instanceof Error ? e.message : 'parse error'}`);
      return;
    }
    if (!isRecord(parsed)) {
      fail('line must be a JSON object');
      return;
    }
    const obj = parsed;

    const idOk = typeof obj.id === 'string' && obj.id.trim() !== '';
    if (!idOk) fail('id must be a non-empty string');

    const type = resolveType(obj, fail);

    const questionOk = typeof obj.question === 'string' && obj.question.trim() !== '';
    if (!questionOk) fail('question must be a non-empty string');

    const sourcesOk = isStringArray(obj.expectedSources);
    if (!sourcesOk) fail('expectedSources must be an array of strings');

    const answerOk = obj.referenceAnswer === null || typeof obj.referenceAnswer === 'string';
    if (!answerOk) fail('referenceAnswer must be a string or null');

    const mentionOk = !has(obj, 'mustMention') || isStringArray(obj.mustMention);
    if (!mentionOk) fail('mustMention must be an array of strings');

    const abstainOk = typeof obj.shouldAbstain === 'boolean';
    if (!abstainOk) fail('shouldAbstain must be a boolean');

    // Cross-field rules, each applied only when the fields it reads are valid.
    const sources = sourcesOk ? (obj.expectedSources as string[]) : undefined;
    if (obj.shouldAbstain === true) {
      if (sources && sources.length > 0) {
        fail('expectedSources must be empty when shouldAbstain is true');
      }
      if (answerOk && obj.referenceAnswer !== null) {
        fail('referenceAnswer must be null when shouldAbstain is true');
      }
    }
    if (obj.shouldAbstain === false) {
      if (type && type !== 'ambiguous' && sources && sources.length === 0) {
        fail(`expectedSources must have at least one source for type "${type}" when shouldAbstain is false`);
      }
      if (type === 'unanswerable') {
        fail('shouldAbstain must be true for an unanswerable case');
      }
    }

    if (idOk) {
      const id = obj.id as string;
      const first = firstSeen.get(id);
      if (first === undefined) {
        firstSeen.set(id, line);
      } else {
        fail(`duplicate id "${id}" (first seen on line ${first})`);
      }
    }

    if (lineErrors === 0 && type) {
      cases.push({
        id: obj.id as string,
        type,
        question: obj.question as string,
        expectedSources: obj.expectedSources as string[],
        referenceAnswer: obj.referenceAnswer as string | null,
        mustMention: has(obj, 'mustMention') ? (obj.mustMention as string[]) : [],
        shouldAbstain: obj.shouldAbstain as boolean,
      });
    }
  });

  if (!sawContent) {
    errors.push({ line: 0, message: 'file contains no cases' });
  }

  errors.sort((a, b) => a.line - b.line);
  return { cases, errors };
}
