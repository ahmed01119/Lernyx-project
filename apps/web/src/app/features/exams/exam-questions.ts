import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import type { ExamDetail, ExamQuestion } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState } from '../../shared/ui/states';
import { ExamsApi } from './exams.api';
import { QuestionForm, type QuestionSave } from './question-form';

/** Codes that mean someone else changed the questions meanwhile: reload and say so. */
const STALE = new Set(['VERSION_CONFLICT', 'QUESTIONS_CHANGED', 'QUESTION_NOT_FOUND']);

/**
 * The questions of an exam (M3.1), or of a questions assignment (M3.5b), which keeps them the same
 * way: written, edited, reordered and removed in place. The page holding it owns the detail.
 */
@Component({
  selector: 'app-exam-questions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxCountPipe,
    LxNumberPipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    QuestionForm,
  ],
  host: { class: 'block' },
  template: `
    @if (notice(); as n) {
      <app-alert class="mb-3 block" [tone]="n.tone">{{ n.key | transloco }}</app-alert>
    }
    <section class="flex flex-col gap-3">
      @if (!exam().questions.length && editing() !== 'new') {
        <app-empty-state
          icon="exam"
          [title]="emptyTitle() | transloco"
          [body]="emptyBody() | transloco"
        >
          @if (canEdit()) {
            <button appButton type="button" variant="accent" (click)="startNew()">
              <app-icon name="plus" [size]="18" />{{ 'exams.q.add' | transloco }}
            </button>
          }
        </app-empty-state>
      }

      @for (
        q of exam().questions;
        track q.id;
        let i = $index;
        let first = $first;
        let last = $last
      ) {
        @if (editing() === q.id) {
          <app-question-form
            [question]="q"
            [busy]="busy()"
            [serverErrors]="fieldErrors()"
            [serverError]="formError()"
            (saved)="saveQuestion($event, q)"
            (cancelled)="stopEditing()"
          />
        } @else {
          <article class="flex flex-col gap-3 rounded-card bg-card p-4 shadow-card">
            <div class="flex items-center gap-2">
              <span
                class="num flex-none rounded-full bg-ink px-2.5 py-0.5 text-tag font-medium text-on-ink"
              >
                {{ 'exams.questionN' | transloco: { n: (i + 1 | lxNumber) } }}
              </span>
              <span class="flex-none rounded-full bg-row px-2.5 py-0.5 text-tag text-muted">
                {{ 'exams.kinds.' + q.kind | transloco }}
              </span>
              <span class="num flex-1 text-tag text-muted">{{
                q.points | lxCount: 'exams.pointCount'
              }}</span>
              @if (canEdit()) {
                <span class="flex flex-none items-center">
                  <button
                    type="button"
                    class="lx-icon-btn"
                    [disabled]="first || busy()"
                    [attr.aria-label]="'courses.moveUp' | transloco"
                    [title]="'courses.moveUp' | transloco"
                    (click)="move(i, -1)"
                  >
                    <app-icon name="chevron-up" [size]="16" />
                  </button>
                  <button
                    type="button"
                    class="lx-icon-btn"
                    [disabled]="last || busy()"
                    [attr.aria-label]="'courses.moveDown' | transloco"
                    [title]="'courses.moveDown' | transloco"
                    (click)="move(i, 1)"
                  >
                    <app-icon name="chevron-down" [size]="16" />
                  </button>
                  <button
                    type="button"
                    class="lx-icon-btn"
                    [attr.aria-label]="'exams.q.edit' | transloco"
                    [title]="'exams.q.edit' | transloco"
                    (click)="startEditing(q.id)"
                  >
                    <app-icon name="pencil" [size]="16" />
                  </button>
                  <button
                    type="button"
                    class="lx-icon-btn"
                    [attr.aria-label]="'exams.q.delete' | transloco"
                    [title]="'exams.q.delete' | transloco"
                    (click)="confirming.set(q.id)"
                  >
                    <app-icon name="trash" [size]="16" />
                  </button>
                </span>
              }
            </div>
            <p class="m-0 whitespace-pre-line text-body">
              <bdi>{{ q.body }}</bdi>
            </p>
            @if (q.imageUrl) {
              <img
                [src]="q.imageUrl"
                alt=""
                class="max-h-48 max-w-full self-start rounded-row border border-line bg-white object-contain"
              />
            }
            @if (q.options.length) {
              <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
                @for (o of q.options; track o.id) {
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
            @if (q.kind === 'TRUE_FALSE') {
              <span
                class="flex items-center gap-2 self-start rounded-row bg-positive-soft px-3 py-2 text-body text-positive"
              >
                <app-icon name="check" [size]="15" [stroke]="2.4" />{{
                  (q.answer ? 'exams.true' : 'exams.false') | transloco
                }}
              </span>
            }
            @if (q.explanation) {
              <p class="m-0 whitespace-pre-line text-caption text-muted">
                <span class="font-medium"
                  >{{
                    (q.kind === 'ESSAY' ? 'exams.q.modelAnswer' : 'exams.q.explanation')
                      | transloco
                  }}:</span
                >
                {{ ' ' }}<bdi>{{ q.explanation }}</bdi>
              </p>
            }
            @if (confirming() === q.id) {
              <div class="flex flex-wrap items-center gap-2 rounded-row bg-accent-soft px-3 py-2">
                <span class="flex-1 text-caption text-accent-text">{{
                  'exams.q.deleteConfirm' | transloco
                }}</span>
                <button
                  appButton
                  type="button"
                  variant="accent"
                  size="sm"
                  [loading]="busy()"
                  (click)="removeQuestion(q)"
                >
                  {{ 'courses.delete' | transloco }}
                </button>
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  (click)="confirming.set(null)"
                >
                  {{ 'common.cancel' | transloco }}
                </button>
              </div>
            }
          </article>
        }
      }

      @if (editing() === 'new') {
        <app-question-form
          [busy]="busy()"
          [serverErrors]="fieldErrors()"
          [serverError]="formError()"
          (saved)="saveQuestion($event, null)"
          (cancelled)="stopEditing()"
        />
      } @else if (canEdit() && exam().questions.length) {
        <button appButton type="button" variant="outline" class="self-start" (click)="startNew()">
          <app-icon name="plus" [size]="18" />{{ 'exams.q.add' | transloco }}
        </button>
      }
    </section>
  `,
})
export class ExamQuestions {
  private readonly api = inject(ExamsApi);

  readonly exam = input.required<ExamDetail>();
  readonly canEdit = input(false);
  readonly emptyTitle = input('exams.empty.title');
  readonly emptyBody = input('exams.empty.body');
  /** The detail after a change. */
  readonly changed = output<ExamDetail>();
  /** Changed elsewhere: the page reloads. */
  readonly stale = output<void>();

  protected readonly busy = signal(false);
  /** The question being written: its id, 'new', or none. */
  protected readonly editing = signal<string | null>(null);
  protected readonly confirming = signal<string | null>(null);
  protected readonly notice = signal<{ tone: 'info' | 'error'; key: string } | null>(null);
  protected readonly fieldErrors = signal<Record<string, string>>({});
  protected readonly formError = signal<string | null>(null);

  protected startNew(): void {
    this.clearForm();
    this.editing.set('new');
  }

  protected startEditing(id: string): void {
    this.clearForm();
    this.editing.set(id);
  }

  protected stopEditing(): void {
    this.clearForm();
    this.editing.set(null);
  }

  protected async saveQuestion(save: QuestionSave, question: ExamQuestion | null): Promise<void> {
    const id = this.exam().id;
    await this.run(async () => {
      let detail = question
        ? await this.api.updateQuestion(id, question.id, save.fields)
        : await this.api.addQuestion(id, save.fields);
      this.changed.emit(detail);
      const questionId = question?.id ?? detail.questions.at(-1)!.id;
      if (save.image instanceof File) {
        detail = await this.api.setImage(id, questionId, save.image);
      } else if (save.image === 'remove') {
        detail = await this.api.removeImage(id, questionId);
      }
      this.changed.emit(detail);
      this.stopEditing();
    });
  }

  protected async removeQuestion(question: ExamQuestion): Promise<void> {
    await this.run(async () => {
      this.changed.emit(await this.api.removeQuestion(this.exam().id, question.id));
      this.confirming.set(null);
    });
  }

  protected async move(index: number, delta: number): Promise<void> {
    const before = this.exam();
    const ids = before.questions.map((q) => q.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved);
    // Show the new order at once; put the old one back if saving fails.
    const byId = new Map(before.questions.map((q) => [q.id, q]));
    this.changed.emit({ ...before, questions: ids.map((qid) => byId.get(qid)!) });
    await this.run(
      async () => this.changed.emit(await this.api.reorder(before.id, ids)),
      () => this.changed.emit(before),
    );
  }

  private clearForm(): void {
    this.fieldErrors.set({});
    this.formError.set(null);
    this.notice.set(null);
  }

  private async run(action: () => Promise<void>, undo?: () => void): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.fieldErrors.set({});
    this.formError.set(null);
    this.notice.set(null);
    try {
      await action();
      return true;
    } catch (e) {
      undo?.();
      const error = toApiError(e);
      if (STALE.has(error.code)) {
        this.stale.emit();
        this.editing.set(null);
        this.notice.set({ tone: 'info', key: 'courses.changedElsewhere' });
      } else if (error.fieldErrors.length) {
        this.fieldErrors.set(Object.fromEntries(error.fieldErrors.map((f) => [f.field, f.code])));
      } else if (this.editing()) {
        this.formError.set(error.messageKey);
      } else {
        this.notice.set({ tone: 'error', key: error.messageKey });
      }
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
