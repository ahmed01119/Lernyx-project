import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { ASSIGNMENT_LIMITS, type HandInItem } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { AssignmentsApi } from './assignments.api';
import { HandInFiles } from './hand-in-files';

/** One student's hand-in to mark (M3.5a): the files, late or not, marks and a note. */
@Component({
  selector: 'app-hand-in-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, LxNumberPipe, Button, Icon, HandInFiles],
  host: { class: 'block' },
  template: `
    @let h = item();
    <article class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
      <header class="flex flex-wrap items-start gap-x-4 gap-y-1">
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="text-body font-semibold"
            ><bdi>{{ h.student.name }}</bdi></span
          >
          @if (showAssignment()) {
            <span class="truncate text-caption text-muted"
              ><bdi>{{ h.assignmentTitle }}</bdi> · <bdi>{{ h.courseTitle }}</bdi></span
            >
          }
        </div>
        <span class="flex flex-wrap items-center gap-2">
          @if (h.late) {
            <span
              class="rounded-full bg-accent-soft px-2.5 py-0.5 text-tag font-medium text-accent-text"
              >{{ 'assignments.late' | transloco }}</span
            >
          }
          @if (h.sends > 1) {
            <span class="num rounded-full bg-row px-2.5 py-0.5 text-tag text-muted">{{
              'assignments.sentTimes' | transloco: { n: (h.sends | lxNumber) }
            }}</span>
          }
          <span class="num text-caption text-muted">{{
            'assignments.sentOn' | transloco: { when: (h.submittedAt | lxDate: when) }
          }}</span>
        </span>
      </header>

      <app-hand-in-files [files]="h.files" [open]="open" />

      <div class="flex flex-col gap-3 border-t border-line pt-4">
        <div
          class="flex flex-wrap items-center gap-2"
          [attr.role]="h.maxScore <= 10 ? 'radiogroup' : null"
          [attr.aria-label]="'grading.marks' | transloco"
        >
          <span class="text-caption font-medium">{{ 'grading.marks' | transloco }}</span>
          @if (h.maxScore <= 10) {
            @for (n of choices(); track n) {
              <button
                type="button"
                role="radio"
                class="num size-9 cursor-pointer rounded-full border text-caption font-semibold"
                [class]="
                  score() === n
                    ? 'border-transparent bg-ink text-on-ink'
                    : 'border-line bg-card text-fg hover:bg-row'
                "
                [attr.aria-checked]="score() === n"
                (click)="score.set(n)"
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
              [attr.max]="h.maxScore"
              [value]="score() ?? ''"
              [attr.aria-label]="'grading.marks' | transloco"
              (input)="
                score.set($any($event.target).value === '' ? null : +$any($event.target).value)
              "
            />
          }
          <span class="num text-caption text-muted">/ {{ h.maxScore | lxNumber }}</span>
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
              (h.markedAt ? 'grading.update' : 'grading.save') | transloco
            }}
          </button>
          @if (h.markedAt) {
            <span class="num text-caption text-muted">{{
              'grading.markedBy'
                | transloco: { name: h.markedBy ?? '', when: (h.markedAt | lxDate: when) }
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
export class HandInCard implements OnInit {
  private readonly api = inject(AssignmentsApi);

  readonly item = input.required<HandInItem>();
  /** In the queue across assignments: name the assignment. */
  readonly showAssignment = input(true);
  readonly marked = output<HandInItem>();
  /** The student sent it again meanwhile: the list should load again. */
  readonly stale = output<void>();

  protected readonly noteMax = ASSIGNMENT_LIMITS.note;
  protected readonly when = { dateStyle: 'medium', timeStyle: 'short' } as const;
  protected readonly score = signal<number | null>(null);
  protected readonly note = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly open = (fileId: string) => this.api.fileUrl(fileId);

  protected readonly choices = computed(() =>
    Array.from({ length: this.item().maxScore + 1 }, (_, i) => i),
  );
  protected readonly valid = computed(() => {
    const n = this.score();
    return n !== null && Number.isInteger(n) && n >= 0 && n <= this.item().maxScore;
  });

  ngOnInit(): void {
    this.score.set(this.item().score);
    this.note.set(this.item().note ?? '');
  }

  protected async save(): Promise<void> {
    const score = this.score();
    if (score === null || !this.valid()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.marked.emit(await this.api.mark(this.item(), score, this.note().trim()));
    } catch (e) {
      const error = toApiError(e);
      if (error.code === 'VERSION_CONFLICT') this.stale.emit();
      else this.error.set(error.messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
