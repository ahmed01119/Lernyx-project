import { REPLY_GAP } from '@edu/shared';
import type { Env } from '../../../config/env.js';
import { NO_COST } from '../../ai/application/ai-cost.js';
import type { ReplyBrief, ReplyOutcome, ReplyWriter } from '../application/reply-writer.port.js';
import { ClaudeReplyWriter } from './claude.reply-writer.js';

/** Stands in for the AI on a developer's machine and in tests (`AI_MODE=sample`). */
export class SampleReplyWriter implements ReplyWriter {
  readonly model = 'sample';

  ceiling(): number {
    return 1000;
  }

  write({ questions, talk }: ReplyBrief): Promise<ReplyOutcome> {
    const asked = talk.findLast((m) => !m.fromTeam)?.body ?? '';
    const known = questions.find((q) => q.question === asked);
    return Promise.resolve({
      state: 'DONE',
      reply: known?.answer ?? `${REPLY_GAP}\n— ${asked.slice(0, 100)}`,
      ownKnowledge: false,
      usage: { ...NO_COST, costMicros: 1 },
    });
  }
}

export function replyWriterFromEnv(env: Env): ReplyWriter | null {
  if (env.AI_MODE === 'claude') return new ClaudeReplyWriter(env.ANTHROPIC_API_KEY!);
  return env.AI_MODE === 'sample' ? new SampleReplyWriter() : null;
}
