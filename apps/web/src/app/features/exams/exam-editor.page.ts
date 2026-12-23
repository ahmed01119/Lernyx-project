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
import type { ExamDetail, LessonOutline } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Icon } from '../../shared/ui/icon';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LessonRelease } from '../courses/lesson-release';
import { ExamPreview } from './exam-preview';
import { ExamResultsView } from './exam-results';
import { ExamSettings } from './exam-settings';
import { ExamsApi, type ExamSettingsFields } from './exams.api';
import { ExamQuestions } from './exam-questions';

type Tab = 'questions' | 'settings' | 'preview' | 'results';

/** Codes that mean someone else changed the exam meanwhile: reload and say so. */
const STALE = new Set(['VERSION_CONFLICT']);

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
    Alert,
    Icon,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    LessonRelease,
    ExamPreview,
    ExamResultsView,
    ExamSettings,
    ExamQuestions,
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
            <app-exam-questions
              [exam]="e"
              [canEdit]="canEdit"
              (changed)="exam.set($event)"
              (stale)="load()"
            />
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
      } else if (this.tab() === 'settings') {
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
