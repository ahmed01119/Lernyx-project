import type { Env } from '../../../config/env.js';
import { NO_COST } from '../../ai/application/ai-cost.js';
import type {
  QuestionBrief,
  QuestionsOutcome,
  QuestionWriter,
} from '../application/question-writer.port.js';
import { ClaudeQuestionWriter } from './claude.question-writer.js';

/** Stands in for the AI on a developer's machine and in tests (`AI_MODE=sample`). */
export class SampleQuestionWriter implements QuestionWriter {
  readonly model = 'sample';

  ceiling(): number {
    return 1000;
  }

  write({ topic, count, kind, known }: QuestionBrief): Promise<QuestionsOutcome> {
    const choice = kind === 'SINGLE' || kind === 'MULTIPLE';
    return Promise.resolve({
      state: 'DONE',
      questions: Array.from({ length: count }, (_, i) => {
        const n = known.length + i + 2;
        return {
          body: `${topic || '—'}: ${n} × 3 = ${kind === 'TRUE_FALSE' ? n * 3 : '?'}`,
          options: choice
            ? [n * 3, n * 3 + 1, n + 3, n * 2].map((v, j) => ({
                body: String(v),
                isCorrect: j === 0,
              }))
            : [],
          answer: kind === 'TRUE_FALSE' ? true : null,
          explanation: `${n} + ${n} + ${n} = ${n * 3}`,
        };
      }),
      usage: { ...NO_COST, costMicros: 1 },
    });
  }
}

export function questionWriterFromEnv(env: Env): QuestionWriter | null {
  if (env.AI_MODE === 'claude') return new ClaudeQuestionWriter(env.ANTHROPIC_API_KEY!);
  return env.AI_MODE === 'sample' ? new SampleQuestionWriter() : null;
}
