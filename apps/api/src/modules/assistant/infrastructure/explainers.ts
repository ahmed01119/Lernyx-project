import type { Env } from '../../../config/env.js';
import { NO_COST } from '../../ai/application/ai-cost.js';
import type {
  LessonBrief,
  LessonExplainer,
  LessonOutcome,
} from '../application/lesson-explainer.port.js';
import { ClaudeExplainer } from './claude.explainer.js';

/** Stands in for the AI on a developer's machine and in tests (`AI_MODE=sample`). */
export class SampleExplainer implements LessonExplainer {
  readonly model = 'sample';

  ceiling(): number {
    return 1000;
  }

  /** Gives back the lesson's text: it explains nothing, and checks nothing. */
  explain({ text }: LessonBrief): Promise<LessonOutcome> {
    return Promise.resolve({
      state: 'DONE',
      reply: { about: 'LESSON', answer: text.slice(0, 600), added: '' },
      usage: { ...NO_COST, costMicros: 1 },
    });
  }
}

export function explainerFromEnv(env: Env): LessonExplainer | null {
  if (env.AI_STUDENT_ASSISTANT === 'off') return null;
  if (env.AI_MODE === 'claude') return new ClaudeExplainer(env.ANTHROPIC_API_KEY!);
  return env.AI_MODE === 'sample' ? new SampleExplainer() : null;
}
