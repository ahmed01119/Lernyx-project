import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  input,
  output,
  signal,
} from '@angular/core';
import { GRADING_NOTE_MAX, type GradingItem } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { GradingApi } from './grading.api';

/** One written answer to mark: the question, the model answer, the student's text, marks, note. */
@Component({
  selector: 'app-grade-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, LxDatePipe, LxNumberPipe, Button, Icon],
  host: { class: 'block' },
  template: `
    @let a = item();
    <article class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
      <header class="flex flex-wrap items-start gap-x-4 gap-y-1">
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="text-body font-semibold"
            ><bdi>{{ a.student.name }}</bdi></span
          >
          <span class="truncate text-caption text-muted"
            ><bdi>{{ a.examTitle }}</bdi> · <bdi>{{ a.courseTitle }}</bdi></span
          >
        </div>
        <span class="num text-caption text-muted">{{
          'grading.attemptOn'
            | transloco: { n: (a.attemptNumber | lxNumber), when: (a.submittedAt | lxDate: when) }
        }}</span>
      </header>

      <div class="flex flex-col gap-2 rounded-row bg-row p-4">
        <span class="num text-tag font-medium text-muted">{{
          a.question.points | lxCount: 'exams.pointCount'
        }}</span>
        <p class="m-0 text-body whitespace-pre-line">
          <bdi>{{ a.question.body }}</bdi>
        </p>
        @if (a.question.imageUrl) {
          <img
            [src]="a.question.imageUrl"
            alt=""
            class="max-h-60 max-w-full self-start rounded-row border border-line bg-white object-contain"
          />
        }
        @if (a.question.explanation) {
          <p class="m-0 text-caption whitespace-pre-line text-muted">
            <span class="font-semibold">{{ 'grading.model' | transloco }} </span><bdi>{{
              a.question.explanation
            }}</bdi>
          </p>
        }
      </div>

      <div class="flex flex-col gap-1.5">
        <span class="text-caption font-medium">{{ 'grading.studentAnswer' | transloco }}</span>
        <p class="m-0 rounded-row border border-line px-4 py-3 text-body whitespace-pre-line">
          <bdi>{{ a.text }}</bdi>
        </p>
      </div>

      <div class="flex flex-col gap-3 border-t border-line pt-4">
        <div
          class="flex flex-wrap items-center gap-2"
          role="radiogroup"
          [attr.aria-label]="'grading.marks' | transloco"
        >
          <span class="text-caption font-medium">{{ 'grading.marks' | transloco }}</span>
          @if (a.question.points <= 10) {
            @for (n of choices(); track n) {
              <button
                type="button"
                role="radio"
                class="num size-9 cursor-pointer rounded-full border text-caption font-semibold"
                [class]="
                  earned() === n
                    ? 'border-transparent bg-ink text-on-ink'
                    : 'border-line bg-card text-fg hover:bg-row'
                "
                [attr.aria-checked]="earned() === n"
                (click)="earned.set(n)"
              >
                {{ n | lxNumber }}
              </button>
            }
          } @else {
            <input
              type="number"
              class="lx-input num w-24"
              dir="ltr"
              min="0"
              [attr.max]="a.question.points"
              [value]="earned() ?? ''"
              [attr.aria-label]="'grading.marks' | transloco"
              (input)="
                earned.set($any($event.target).value === '' ? null : +$any($event.target).value)
              "
            />
          }
          <span class="num text-caption text-muted">/ {{ a.question.points | lxNumber }}</span>
        </div>
        <textarea
          class="lx-input"
          rows="2"
          [maxLength]="noteMax"
          [value]="note()"
          [placeholder]="'grading.notePlaceholder' | transloco"
          [attr.aria-label]="'grading.note' | transloco"
          (input)="note.set($any($event.target).value)"
        ></textarea>
        <div class="flex flex-wrap items-center gap-3">
          <button
            appButton
            type="button"
            variant="accent"
            size="sm"
            [disabled]="!valid()"
            [loading]="busy()"
            (click)="save()"
          >
            <app-icon name="check" [size]="15" />{{
              (a.earned === null ? 'grading.save' : 'grading.update') | transloco
            }}
          </button>
          @if (a.gradedAt) {
            <span class="num text-caption text-muted">{{
              'grading.markedBy'
                | transloco: { name: a.gradedBy ?? '', when: (a.gradedAt | lxDate: when) }
            }}</span>
          }
          @if (error(); as e) {
            <span class="text-caption text-accent-text" role="alert">{{ e | transloco }}</span>
          }
        </div>
      </div>
    </article>
  `,
})
export class GradeCard implements OnInit {
  private readonly api = inject(GradingApi);

  readonly item = input.required<GradingItem>();
  readonly marked = output<GradingItem>();

  protected readonly noteMax = GRADING_NOTE_MAX;
  protected readonly when = { dateStyle: 'medium', timeStyle: 'short' } as const;
  protected readonly earned = signal<number | null>(null);
  protected readonly note = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly choices = computed(() =>
    Array.from({ length: this.item().question.points + 1 }, (_, i) => i),
  );
  protected readonly valid = computed(() => {
    const n = this.earned();
    return n !== null && Number.isInteger(n) && n >= 0 && n <= this.item().question.points;
  });

  ngOnInit(): void {
    this.earned.set(this.item().earned);
    this.note.set(this.item().note ?? '');
  }

  protected async save(): Promise<void> {
    const earned = this.earned();
    if (earned === null || !this.valid()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.marked.emit(await this.api.grade(this.item().answerId, earned, this.note().trim()));
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
