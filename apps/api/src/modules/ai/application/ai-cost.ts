/** What a request to an AI provider came to. */
export interface AiCost {
  inputTokens: number;
  outputTokens: number;
  /** Millionths of a dollar. */
  costMicros: number;
}

export const NO_COST: AiCost = { inputTokens: 0, outputTokens: 0, costMicros: 0 };

/** Refused before it started, so it costs nothing. */
export class AiNotSent extends Error {}

type Outcome =
  { state: 'DONE'; usage: AiCost } | { state: 'FAILED'; reason: string; usage: AiCost };

/**
 * What a request came to: its answer, or why there is none, and its cost. The cost is null when
 * the line broke: it may have been answered, so the most it can cost stays counted.
 */
export async function settle<O extends Outcome>(
  request: Promise<O>,
): Promise<
  | { answer: Extract<O, { state: 'DONE' }>; error: null; usage: AiCost }
  | { answer: null; error: string; usage: AiCost | null }
> {
  let outcome: O;
  try {
    outcome = await request;
  } catch (error) {
    if (error instanceof AiNotSent) return { answer: null, error: error.message, usage: NO_COST };
    return { answer: null, error: error instanceof Error ? error.name : 'unknown', usage: null };
  }
  return outcome.state === 'FAILED'
    ? { answer: null, error: outcome.reason, usage: outcome.usage }
    : {
        answer: outcome as Extract<O, { state: 'DONE' }>,
        error: null,
        usage: outcome.usage,
      };
}
