import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ExamDetail, ExamQuestion, LessonOutline } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LessonRelease } from '../courses/lesson-release';
import { ExamPreview } from './exam-preview';
import { ExamResultsView } from './exam-results';
import { ExamSettings } from './exam-settings';
import { ExamsApi, type ExamSettingsFields } from './exams.api';
import { QuestionForm, type QuestionSave } from './question-form';

type Tab = 'questions' | 'settings' | 'preview' | 'results';

/** Codes that mean someone else changed the exam meanwhile: reload and say so. */
const STALE = new Set(['VERSION_CONFLICT', 'QUESTIONS_CHANGED', 'QUESTION_NOT_FOUND']);

/**
 * One exam of a course (M3.1): its questions, its settings and when it shows, and a view of it as
 * students see it. Reached from the course outline.
 */
@Component({
  selector: 'app-exam-editor-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxNumberPipe,
    Alert,
    Button,
    Icon,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    LessonRelease,
    ExamPreview,
    ExamResultsView,
    ExamSettings,
    QuestionForm,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <a
        routerLink="../.."
        class="flex items-center gap-1.5 self-start text-caption font-medium text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'exams.backToCourse' | transloco
        }}
      </a>

      @if (loading()) {
        <app-skeleton-rows [rows]="4" />
      } @else if (loadError(); as e) {
        <app-error-state [messageKey]="e" (retry)="load()" />
      } @else if (exam(); as e) {
        <header class="flex flex-wrap items-start gap-4">
          <span
            class="flex size-12 flex-none items-center justify-center rounded-full bg-accent-soft text-accent-text"
          >
            <app-icon name="exam" [size]="22" />
          </span>
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <h1 class="m-0 text-kpi font-semibold">
              <bdi>{{ e.item.title }}</bdi>
            </h1>
            <span class="truncate text-caption text-muted"
              ><bdi>{{ e.courseTitle }}</bdi> · <bdi>{{ e.unitTitle }}</bdi></span
            >
            <span class="num text-caption text-muted">
              {{ e.questions.length | lxCount: 'exams.questionCount' }} ·
              {{ e.totalPoints | lxCount: 'exams.pointCount' }} ·
              {{
                e.durationMinutes
                  ? (e.durationMinutes | lxCount: 'exams.minuteCount')
                  : ('exams.noTimeLimit' | transloco)
              }}
            </span>
          </div>
        </header>

        <app-segmented
          class="max-w-[540px]"
          [options]="tabs()"
          [label]="'exams.tabs.label' | transloco"
          [value]="tab()"
          (valueChange)="tab.set($event)"
        />

        @if (notice(); as n) {
          <app-alert [tone]="n.tone">{{ n.key | transloco }}</app-alert>
        }
        @if (e.attemptCount) {
          <!-- Students have sat it (M3.2): changes apply to new attempts only. -->
          <p
            class="m-0 flex items-start gap-2 rounded-row bg-row px-4 py-2.5 text-caption text-muted"
          >
            <app-icon name="flag" [size]="15" class="mt-0.5 flex-none" />
            <span class="num">{{
              'exams.attemptsTaken'
                | transloco: { n: (e.attemptCount | lxCount: 'exams.attemptCount') }
            }}</span>
          </p>
        }

        @switch (tab()) {
          @case ('questions') {
            <section class="flex flex-col gap-3">
              @if (!e.questions.length && editing() !== 'new') {
                <app-empty-state
                  icon="exam"
                  [title]="'exams.empty.title' | transloco"
                  [body]="'exams.empty.body' | transloco"
                >
                  @if (canEdit) {
                    <button appButton type="button" variant="accent" (click)="startNew()">
                      <app-icon name="plus" [size]="18" />{{ 'exams.q.add' | transloco }}
                    </button>
                  }
                </app-empty-state>
              }

              @for (
                q of e.questions;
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
                      @if (canEdit) {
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
                      <div
                        class="flex flex-wrap items-center gap-2 rounded-row bg-accent-soft px-3 py-2"
                      >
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
              } @else if (canEdit && e.questions.length) {
                <button
                  appButton
                  type="button"
                  variant="outline"
                  class="self-start"
                  (click)="startNew()"
                >
                  <app-icon name="plus" [size]="18" />{{ 'exams.q.add' | transloco }}
                </button>
              }
            </section>
          }
          @case ('settings') {
            <section class="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
              <div class="rounded-card bg-card p-5 shadow-card">
                <app-exam-settings
                  [exam]="e"
                  [canEdit]="canEdit"
                  [busy]="busy()"
                  [saved]="settingsSaved()"
                  [serverErrors]="fieldErrors()"
                  [serverError]="formError()"
                  (save)="saveSettings($event)"
                />
              </div>
              @if (canPublish) {
                <div class="self-start rounded-card bg-card p-5 shadow-card">
                  <app-lesson-release
                    [lesson]="e.item"
                    (released)="released($event)"
                    (stale)="load()"
                  />
                </div>
              }
            </section>
          }
          @case ('results') {
            <app-exam-results [examId]="e.id" />
          }
          @case ('preview') {
            @if (e.questions.length) {
              <app-exam-preview [exam]="e" />
            } @else {
              <app-empty-state
                icon="eye"
                [title]="'exams.preview.emptyTitle' | transloco"
                [body]="'exams.preview.emptyBody' | transloco"
              />
            }
          }
        }
      }
    </div>
  `,
})
export class ExamEditorPage implements OnInit {
  private readonly api = inject(ExamsApi);
  private readonly workspace = inject(WorkspaceContext);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  /** Route parameter (component input binding). */
  readonly examId = input.required<string>();

  protected readonly canEdit = this.workspace.can('content.course.edit');
  protected readonly canPublish = this.workspace.can('content.lesson.publish');
  protected readonly canSeeResults = this.workspace.can('assessment.result.view');

  protected readonly exam = signal<ExamDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly tab = signal<Tab>('questions');
  /** The question being written: its id, 'new', or none. */
  protected readonly editing = signal<string | null>(null);
  protected readonly confirming = signal<string | null>(null);
  protected readonly notice = signal<{ tone: 'info' | 'error'; key: string } | null>(null);
  protected readonly fieldErrors = signal<Record<string, string>>({});
  protected readonly formError = signal<string | null>(null);
  protected readonly settingsSaved = signal(false);

  protected readonly tabs = computed<SegmentOption<Tab>[]>(() => {
    this.language.lang();
    const tabs: Tab[] = ['questions', 'settings', 'preview'];
    // Results (M3.3b) for those allowed to see them.
    if (this.canSeeResults) tabs.push('results');
    return tabs.map((value) => ({
      value,
      label: this.transloco.translate(`exams.tabs.${value}`),
    }));
  });

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(!this.exam());
    this.loadError.set(null);
    try {
      this.exam.set(await this.api.get(this.examId()));
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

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
    const id = this.examId();
    await this.run(async () => {
      let detail = question
        ? await this.api.updateQuestion(id, question.id, save.fields)
        : await this.api.addQuestion(id, save.fields);
      this.exam.set(detail);
      const questionId = question?.id ?? detail.questions.at(-1)!.id;
      if (save.image instanceof File) {
        detail = await this.api.setImage(id, questionId, save.image);
      } else if (save.image === 'remove') {
        detail = await this.api.removeImage(id, questionId);
      }
      this.exam.set(detail);
      this.stopEditing();
    });
  }

  protected async removeQuestion(question: ExamQuestion): Promise<void> {
    await this.run(async () => {
      this.exam.set(await this.api.removeQuestion(this.examId(), question.id));
      this.confirming.set(null);
    });
  }

  protected async move(index: number, delta: number): Promise<void> {
    const before = this.exam()!;
    const ids = before.questions.map((q) => q.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + delta, 0, moved);
    // Show the new order at once; put the old one back if saving fails.
    const byId = new Map(before.questions.map((q) => [q.id, q]));
    this.exam.set({ ...before, questions: ids.map((qid) => byId.get(qid)!) });
    await this.run(
      async () => this.exam.set(await this.api.reorder(this.examId(), ids)),
      () => this.exam.set(before),
    );
  }

  protected async saveSettings(fields: ExamSettingsFields): Promise<void> {
    this.settingsSaved.set(false);
    const current = this.exam()!;
    const ok = await this.run(async () => {
      this.exam.set(await this.api.saveSettings(this.examId(), current.version, fields));
    });
    if (ok) {
      this.settingsSaved.set(true);
      setTimeout(() => this.settingsSaved.set(false), 2000);
    }
  }

  protected released(item: LessonOutline): void {
    this.exam.update((e) => (e ? { ...e, item } : e));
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
        await this.load();
        this.notice.set({ tone: 'info', key: 'courses.changedElsewhere' });
      } else if (error.fieldErrors.length) {
        this.fieldErrors.set(Object.fromEntries(error.fieldErrors.map((f) => [f.field, f.code])));
      } else if (this.editing() || this.tab() === 'settings') {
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
