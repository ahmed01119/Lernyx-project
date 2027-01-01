import Anthropic from '@anthropic-ai/sdk';
import type { z } from 'zod';
import { type AiCost, AiNotSent, NO_COST } from '../application/ai-cost.js';

export const CLAUDE_MODEL = 'claude-opus-5-6';

/** Dollars per million tokens, so also millionths of a dollar per token. */
export interface Price {
  input: number;
  output: number;
}

export type ClaudeReply<T> =
  { state: 'DONE'; value: T; usage: AiCost } | { state: 'FAILED'; reason: string; usage: AiCost };

/** Reads a reply in a fixed format; anything that does not fit is a failure, still paid for. */
export function readReply<T>(
  message: Pick<Anthropic.Message, 'stop_reason' | 'content' | 'usage'>,
  schema: z.ZodType<T>,
  price: Price,
): ClaudeReply<T> {
  const { usage } = message;
  const inputTokens =
    usage.input_tokens +
    (usage.cache_creation_input_tokens ?? 0) +
    (usage.cache_read_input_tokens ?? 0);
  const spent: AiCost = {
    inputTokens,
    outputTokens: usage.output_tokens,
    costMicros: Math.ceil(inputTokens * price.input + usage.output_tokens * price.output),
  };
  if (message.stop_reason !== 'end_turn') return failed(message.stop_reason ?? 'unknown', spent);
  const text = message.content.findLast((b) => b.type === 'text')?.text ?? '';
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return failed('not_json', spent);
  }
  const value = schema.safeParse(json);
  return value.success
    ? { state: 'DONE', value: value.data, usage: spent }
    : failed('wrong_shape', spent);
}

export const failed = (reason: string, usage: AiCost = NO_COST) => ({
  state: 'FAILED' as const,
  reason,
  usage,
});

/** An answer with a status is a refusal; a broken connection may have gone through. */
export function sendingFailed(error: unknown): unknown {
  return error instanceof Anthropic.APIError && typeof error.status === 'number'
    ? new AiNotSent(`${error.status} ${error.name}`)
    : error;
}

/**
 * The most a request can cost. Arabic comes to a token for two letters or fewer; one for each
 * letter is never too low.
 */
export const ceilingOf = (letters: number, maxOutput: number, price: Price) =>
  Math.ceil((letters + 1000) * price.input + maxOutput * price.output);
