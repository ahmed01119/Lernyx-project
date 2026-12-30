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
