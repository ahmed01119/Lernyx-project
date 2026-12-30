import type { Env } from '../../../config/env.js';
import { NO_COST } from '../../ai/application/ai-cost.js';
import type {
  SummaryBrief,
  SummaryOutcome,
  SummaryWriter,
} from '../application/summary-writer.port.js';
import { ClaudeSummaryWriter } from './claude.summary-writer.js';

/** Stands in for the AI on a developer's machine and in tests (`AI_MODE=sample`). */
export class SampleSummaryWriter implements SummaryWriter {
  readonly model = 'sample';

  ceiling(): number {
    return 1000;
  }

  write({ facts, locale }: SummaryBrief): Promise<SummaryOutcome> {
    const ar = locale === 'ar';
    const { trend, lost, lessons } = facts;
    return Promise.resolve({
      state: 'DONE',
      words: {
        well: [
          ar
            ? `أنهى الطالب ${lessons.finished} من ${lessons.out} من دروس الكورس.`
            : `The student finished ${lessons.finished} of ${lessons.out} lessons.`,
        ],
        hard: lost.slice(0, 1).map((q) => q.question),
        changed: trend
          ? ar
            ? `متوسط آخر الدرجات ${trend.latest}% بعد ${trend.earlier}%.`
            : `The latest marks average ${trend.latest}%, after ${trend.earlier}%.`
          : null,
        actions: [
          ar ? 'راجع معه الأسئلة التي ضاعت درجاتها.' : 'Go over the questions with lost points.',
        ],
      },
      usage: { ...NO_COST, costMicros: 1 },
    });
  }
}

export function summaryWriterFromEnv(env: Env): SummaryWriter | null {
  if (env.AI_MODE === 'claude') return new ClaudeSummaryWriter(env.ANTHROPIC_API_KEY!);
  return env.AI_MODE === 'sample' ? new SampleSummaryWriter() : null;
}
