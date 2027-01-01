import type { Env } from '../../../config/env.js';
import type { FaqDrafter } from '../application/faq-drafter.port.js';
import { ClaudeDrafter } from './claude.drafter.js';
import { SampleDrafter } from './sample.drafter.js';

export function faqDrafterFromEnv(env: Env): FaqDrafter | null {
  if (env.AI_MODE === 'claude') return new ClaudeDrafter(env.ANTHROPIC_API_KEY!);
  return env.AI_MODE === 'sample' ? new SampleDrafter() : null;
}
