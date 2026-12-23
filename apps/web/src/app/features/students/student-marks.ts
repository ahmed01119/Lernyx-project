import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import type { StudentExamMark } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Icon } from '../../shared/ui/icon';
import { ResultsApi } from '../exams/results.api';

/**
 * A student's marks with this teacher (M3.3b), exams and assignments (M3.5b), opened on demand
 * from the student's card.
 */
@Component({
  selector: 'app-student-marks',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, LxDatePipe, LxNumberPipe, Icon],
  host: { class: 'block' },
  template: `
    <button
      type="button"
      class="flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-caption font-medium text-fg hover:underline"
      [attr.aria-expanded]="open()"
      (click)="toggle()"
    >
      <app-icon name="exam" [size]="15" />{{ 'results.marksAll' | transloco }}
      <app-icon [name]="open() ? 'chevron-up' : 'chevron-down'" [size]="14" />
    </button>
    @if (open()) {
      @if (error(); as e) {
        <p class="m-0 mt-2 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
      } @else if (marks(); as list) {
        @if (list.length) {
          <ul class="m-0 mt-2 flex list-none flex-col gap-1.5 p-0">
            @for (m of list; track m.examId) {
              <li class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-row bg-row px-3 py-2">
                <span class="flex min-w-0 flex-1 flex-col">
                  <span class="flex items-center gap-1.5 truncate text-caption font-medium">
                    @if (m.kind === 'ASSIGNMENT') {
                      <app-icon
                        name="homework"
                        [size]="13"
                        class="flex-none text-muted"
                        [attr.aria-label]="'results.assignment' | transloco"
                      />
                    }
                    <bdi class="truncate">{{ m.title }}</bdi>
                  </span>
                  <span class="truncate text-tag text-muted"
                    ><bdi>{{ m.course.title }}</bdi> ·
                    <span class="num">{{ m.lastSubmittedAt | lxDate: day }}</span></span
                  >
                </span>
                @if (m.late) {
                  <span
                    class="rounded-full bg-accent-soft px-2 py-0.5 text-tag font-medium text-accent-text"
                    >{{ 'assignments.late' | transloco }}</span
                  >
                }
                @if (m.passed !== null) {
                  <span
                    class="rounded-full px-2 py-0.5 text-tag font-medium"
                    [class]="
                      m.passed
                        ? 'bg-positive-soft text-positive'
                        : 'bg-accent-soft text-accent-text'
                    "
                    >{{ (m.passed ? 'exams.take.passed' : 'results.failed') | transloco }}</span
                  >
                } @else if (m.pendingEssays) {
                  <span class="rounded-full bg-card px-2 py-0.5 text-tag text-muted">{{
                    'exams.take.pending' | transloco
                  }}</span>
                }
                @if (m.kind === 'EXAM') {
                  <span class="num text-caption text-muted">{{
                    m.attempts | lxCount: 'exams.attemptCount'
                  }}</span>
                }
                <span class="num text-body font-semibold"
                  >{{ m.best === null ? '–' : (m.best | lxNumber) }}
                  <span class="text-caption font-normal text-muted"
                    >/ {{ m.maxScore | lxNumber }}</span
                  ></span
                >
              </li>
            }
          </ul>
        } @else {
          <p class="m-0 mt-2 text-caption text-muted">{{ 'results.noMarksAll' | transloco }}</p>
        }
      } @else {
        <p class="m-0 mt-2 text-caption text-muted">{{ 'common.loading' | transloco }}</p>
      }
    }
  `,
})
export class StudentMarks {
  private readonly api = inject(ResultsApi);

  readonly userId = input.required<string>();

  protected readonly open = signal(false);
  protected readonly marks = signal<StudentExamMark[] | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly day = { dateStyle: 'medium' } as const;

  protected async toggle(): Promise<void> {
    this.open.update((o) => !o);
    if (!this.open() || this.marks()) return;
    this.error.set(null);
    try {
      this.marks.set(await this.api.student(this.userId()));
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    }
  }
}
