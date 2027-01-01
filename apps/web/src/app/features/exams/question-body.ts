import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { ExamQuestion } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { Icon } from '../../shared/ui/icon';

/** A question as its teacher sees it, right answers marked: in an exam (M3.1) and in the bank (M9.1). */
@Component({
  selector: 'app-question-body',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, Icon],
  host: { class: 'flex min-w-0 flex-col gap-3' },
  template: `
    <p class="m-0 whitespace-pre-line text-body">
      <bdi>{{ question().body }}</bdi>
    </p>
    @if (question().imageUrl) {
      <img
        [src]="question().imageUrl"
        alt=""
        class="max-h-48 max-w-full self-start rounded-row border border-line bg-white object-contain"
      />
    }
    @if (question().options.length) {
      <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
        @for (o of question().options; track o.id) {
          <li
            class="flex items-center gap-2 rounded-row px-3 py-2 text-body"
            [class]="o.isCorrect ? 'bg-positive-soft text-positive' : 'bg-row'"
          >
            @if (o.isCorrect) {
              <app-icon name="check" [size]="15" [stroke]="2.4" />
              <span class="sr-only">{{ 'exams.q.right' | transloco }}:</span>
            } @else {
              <span class="inline-block size-[15px]"></span>
            }
            <bdi>{{ o.body }}</bdi>
          </li>
        }
      </ul>
    }
    @if (question().kind === 'TRUE_FALSE') {
      <span
        class="flex items-center gap-2 self-start rounded-row bg-positive-soft px-3 py-2 text-body text-positive"
      >
        <app-icon name="check" [size]="15" [stroke]="2.4" />{{
          (question().answer ? 'exams.true' : 'exams.false') | transloco
        }}
      </span>
    }
    @if (question().explanation && !brief()) {
      <p class="m-0 whitespace-pre-line text-caption text-muted">
        <span class="font-medium"
          >{{
            (question().kind === 'ESSAY' ? 'exams.q.modelAnswer' : 'exams.q.explanation')
              | transloco
          }}:</span
        >
        {{ ' ' }}<bdi>{{ question().explanation }}</bdi>
      </p>
    }
  `,
})
export class QuestionBody {
  readonly question = input.required<Omit<ExamQuestion, 'bankQuestionId'>>();
  /** Without the explanation, for a list to pick from. */
  readonly brief = input(false);
}
