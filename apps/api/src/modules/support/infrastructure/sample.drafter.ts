import type { FaqBrief, FaqDrafter, FaqOutcome } from '../application/faq-drafter.port.js';
import type { DraftGroup } from '../domain/faq.js';

/**
 * Stands in for the AI on a developer's machine and in tests (`AI_MODE=sample`): sends nothing
 * anywhere. Requests of a course that start with the same three words are taken as alike.
 */
export class SampleDrafter implements FaqDrafter {
  readonly model = 'sample';
  private readonly sent = new Map<string, DraftGroup[]>();
  private runs = 0;

  ceiling(): number {
    return 1000;
  }

  send(brief: FaqBrief): Promise<string> {
    const alike = new Map<string, number[]>();
    brief.requests.forEach((r, i) => {
      const start = (r.talk[0]?.body ?? '').toLowerCase().split(/\s+/u).slice(0, 3).join(' ');
      const key = `${r.course}|${start}`;
      alike.set(key, [...(alike.get(key) ?? []), i + 1]);
    });
    const known = new Set(brief.known.map((k) => `${k.course}|${k.question}`));
    const groups: DraftGroup[] = [];
    for (const requests of alike.values()) {
      const [first] = requests.map((n) => brief.requests[n - 1]);
      const question = (first.talk[0]?.body ?? '').slice(0, 200);
      if (requests.length < 3 || known.has(`${first.course}|${question}`)) continue;
      const answers = new Set(
        requests.map((n) => brief.requests[n - 1].talk.findLast((m) => m.fromTeam)?.body ?? ''),
      );
      const [answer] = answers;
      groups.push(
        answers.size === 1 && answer
          ? { requests, question, answer, gap: null }
          : { requests, question, answer: null, gap: 'CONFLICT' },
      );
    }
    const ref = `sample-${++this.runs}`;
    this.sent.set(ref, groups);
    return Promise.resolve(ref);
  }

  collect(ref: string): Promise<FaqOutcome> {
    const usage = { inputTokens: 0, outputTokens: 0, costMicros: 0 };
    const groups = this.sent.get(ref);
    this.sent.delete(ref);
    return Promise.resolve(
      groups
        ? { state: 'DONE', groups, usage }
        : // The worker was restarted in between.
          { state: 'FAILED', reason: 'forgotten', usage },
    );
  }
}
