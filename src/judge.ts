/** What the judge is asked to assess for one answered case. All fields are data. */
export interface JudgeInput {
  question: string;
  answer: string;
  /** Retrieved chunk texts in rank order. */
  chunks: readonly string[];
  /** The golden reference answer, or null when the case has none. */
  referenceAnswer: string | null;
}

/** The prompt sent to a judge. */
export interface JudgePrompt {
  system: string;
  user: string;
}

/** The validated structured verdict a judge must return. */
export interface JudgeVerdict {
  faithful: boolean;
  matchesReference: boolean;
  reason: string;
}

/** Returns the judge's raw text; parsing and validation happen elsewhere. */
export interface JudgeProvider {
  complete(prompt: JudgePrompt): Promise<string>;
}

/** A scripted response: raw text to return, or an error to throw. */
export type FakeJudgeResponse = string | Error;

/** Deterministic, network-free judge. Consumes scripted responses in order and records prompts. */
export class FakeJudgeProvider implements JudgeProvider {
  private readonly script: FakeJudgeResponse[];
  private readonly received: JudgePrompt[] = [];

  constructor(script: readonly FakeJudgeResponse[]) {
    this.script = [...script];
  }

  /** Every prompt received so far, in call order. */
  get prompts(): readonly JudgePrompt[] {
    return this.received;
  }

  complete(prompt: JudgePrompt): Promise<string> {
    this.received.push(prompt);
    const next = this.script.shift();
    if (next === undefined) {
      return Promise.reject(new Error('FakeJudgeProvider script exhausted'));
    }
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }
}
