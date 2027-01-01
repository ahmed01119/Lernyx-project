import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { type AssistantQuestion, CHILD_HELPLINE } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * What came back to a question to the assistant (M10.4b): its words, with what it added of its own
 * knowledge apart; or ours, where AI wrote nothing.
 */
@Component({
  selector: 'app-assistant-answer',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'flex flex-col gap-2 text-caption break-words' },
  template: `
    @let q = question();
    @switch (q.outcome) {
      @case ('ANSWERED') {
        @if (q.examLike) {
          <p class="m-0 text-tag text-muted">{{ 'assistant.chat.examLike' | transloco }}</p>
        }
        @if (q.answer) {
          <p class="m-0 whitespace-pre-line" dir="auto">{{ q.answer }}</p>
        }
        @if (q.added) {
          <div class="flex flex-col gap-1 border-s-2 border-line ps-3">
            <span class="text-tag font-semibold text-muted">{{
              'assistant.chat.added' | transloco
            }}</span>
            <p class="m-0 whitespace-pre-line" dir="auto">{{ q.added }}</p>
          </div>
        }
      }
      @case ('CONCERN') {
        <p class="m-0 font-semibold">{{ 'assistant.chat.concern.title' | transloco }}</p>
        <p class="m-0">{{ 'assistant.chat.concern.adult' | transloco }}</p>
        <p class="m-0">
          {{ 'assistant.chat.concern.call' | transloco }}
          <a
            [href]="'tel:' + helpline"
            dir="ltr"
            class="num font-semibold text-fg underline underline-offset-2"
            >{{ helpline }}</a
          >
        </p>
        <p class="m-0">
          {{ 'assistant.chat.concern.closed' | transloco }}
          {{
            (ownerTold() ? 'assistant.chat.concern.owner' : 'assistant.chat.concern.held')
              | transloco
          }}
        </p>
      }
      @default {
        <p class="m-0">{{ 'assistant.chat.outcome.' + q.outcome | transloco }}</p>
      }
    }
  `,
})
export class AssistantAnswer {
  readonly question = input.required<AssistantQuestion>();
  /** Whether the owner knows of a concern too, or Lernova alone (D123). */
  readonly ownerTold = input.required<boolean>();
  protected readonly helpline = CHILD_HELPLINE;
}
