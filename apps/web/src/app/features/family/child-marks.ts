import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { ChildMark } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';

/** A child's marks for their parent (M6.1), on the child's page and in their week. */
@Component({
  selector: 'app-child-marks',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, LxNumberPipe],
  template: `
    <ul class="m-0 flex list-none flex-col gap-2 p-0">
      @for (m of marks(); track m.examId) {
        <li class="flex flex-wrap items-center gap-3 rounded-row bg-row px-3.5 py-3">
          <span class="flex min-w-0 flex-[1_1_200px] flex-col leading-snug">
            <span class="truncate font-medium"
              ><bdi>{{ m.title }}</bdi></span
            >
            <span class="truncate text-caption text-muted"
              ><bdi>{{ m.course.title }}</bdi> · <bdi>{{ m.teacher.name }}</bdi></span
            >
          </span>
          @if (m.late) {
            <span class="rounded-full bg-accent-soft px-2.5 py-0.5 text-tag text-accent-text">{{
              'assignments.late' | transloco
            }}</span>
          }
          @if (m.passed !== null) {
            <span
              class="rounded-full px-2.5 py-0.5 text-tag font-medium"
              [class]="
                m.passed ? 'bg-positive-soft text-positive' : 'bg-accent-soft text-accent-text'
              "
              >{{ (m.passed ? 'exams.take.passed' : 'results.failed') | transloco }}</span
            >
          }
          <span class="num text-caption text-muted">{{ m.lastSubmittedAt | lxDate }}</span>
          <span class="num font-semibold">
            @if (m.hiddenUntil) {
              {{ 'results.hiddenUntil' | transloco: { when: (m.hiddenUntil | lxDate) } }}
            } @else if (waiting(m)) {
              {{ 'family.child.notMarked' | transloco }}
            } @else {
              <bdi dir="ltr">{{ m.best | lxNumber }} / {{ m.maxScore | lxNumber }}</bdi>
            }
          </span>
        </li>
      }
    </ul>
  `,
})
export class ChildMarks {
  readonly marks = input.required<ChildMark[]>();

  /** Sent, with no mark yet or written answers still to be marked. */
  protected waiting(m: ChildMark): boolean {
    return m.best === null || m.pendingEssays > 0;
  }
}
