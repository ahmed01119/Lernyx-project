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
import type { AssignmentDetail, ExamDetail, LessonOutline } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Icon } from '../../shared/ui/icon';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LessonRelease } from '../courses/lesson-release';
import { ExamPreview } from '../exams/exam-preview';
import { ExamQuestions } from '../exams/exam-questions';
import { ExamResultsView } from '../exams/exam-results';
import { ExamsApi } from '../exams/exams.api';
import { AssignmentSettings } from './assignment-settings';
import { AssignmentsApi, type AssignmentSettingsFields } from './assignments.api';
import { HandInList } from './hand-in-list';

type Tab = 'questions' | 'settings' | 'preview' | 'results' | 'handIns';

/**
 * One assignment of a course (M3.5a): its settings and when it shows, and the students' hand-ins
 * to mark. A questions assignment (M3.5b) has its questions, a preview and results instead, all
 * like an exam's. Reached from the course outline.
 */
@Component({
  selector: 'app-assignment-editor-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    LxNumberPipe,
    Alert,
    Icon,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    LessonRelease,
    AssignmentSettings,
    HandInList,
    ExamPreview,
    ExamQuestions,
    ExamResultsView,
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
      } @else if (assignment(); as a) {
        <header class="flex flex-wrap items-start gap-4">
          <span
            class="flex size-12 flex-none items-center justify-center rounded-full bg-row text-fg"
          >
            <app-icon name="homework" [size]="22" />
          </span>
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <h1 class="m-0 text-kpi font-semibold">
              <bdi>{{ a.item.title }}</bdi>
            </h1>
            <span class="truncate text-caption text-muted"
              ><bdi>{{ a.courseTitle }}</bdi> · <bdi>{{ a.unitTitle }}</bdi></span
            >
            <span class="num text-caption text-muted">
              @if (exam(); as e) {
                {{ e.questions.length | lxCount: 'exams.questionCount' }} ·
              }
              {{ marks() | lxCount: 'exams.pointCount' }} ·
              @if (a.dueAt) {
                {{ 'assignments.dueOn' | transloco: { when: (a.dueAt | lxDate: when) } }}
              } @else {
                {{ 'assignments.noDue' | transloco }}
              }
            </span>
          </div>
          <!-- Hand-ins so far: real counts only. -->
          <dl class="num m-0 flex flex-wrap gap-2">
            @for (s of stats(); track s.key) {
              <div class="flex min-w-24 flex-col rounded-row bg-card px-4 py-2.5 shadow-card">
                <dt class="text-tag text-muted">{{ 'assignments.stats.' + s.key | transloco }}</dt>
                <dd class="m-0 text-heading font-semibold">{{ s.value | lxNumber }}</dd>
              </div>
            }
          </dl>
        </header>

        @if (tabs().length > 1) {
          <app-segmented
            class="max-w-[540px]"
            [options]="tabs()"
            [label]="'assignments.tabs.label' | transloco"
            [value]="tab()"
            (valueChange)="tab.set($event)"
          />
        }

        @if (notice(); as n) {
          <app-alert tone="info">{{ n | transloco }}</app-alert>
        }

        @switch (tab()) {
          @case ('settings') {
            <section class="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
              <div class="rounded-card bg-card p-5 shadow-card">
                <app-assignment-settings
                  [assignment]="settingsView()!"
                  [canEdit]="canEdit"
                  [busy]="busy()"
                  [saved]="saved()"
                  [serverErrors]="fieldErrors()"
                  [serverError]="formError()"
                  (save)="save($event)"
                />
              </div>
              @if (canPublish) {
                <div class="self-start rounded-card bg-card p-5 shadow-card">
                  <app-lesson-release
                    [lesson]="a.item"
                    (released)="released($event)"
                    (stale)="load()"
                  />
                </div>
              }
            </section>
          }
          @case ('handIns') {
            <app-hand-in-list [assignmentId]="a.id" (markedOne)="load()" />
          }
          @case ('questions') {
            @if (exam(); as e) {
              <app-exam-questions
                [exam]="e"
                [canEdit]="canEdit"
                emptyTitle="assignments.emptyQ.title"
                emptyBody="assignments.emptyQ.body"
                (changed)="exam.set($event)"
                (stale)="load()"
              />
            }
          }
          @case ('preview') {
            @if (exam()?.questions?.length) {
              <app-exam-preview [exam]="exam()!" />
            } @else {
              <app-empty-state
                icon="eye"
                [title]="'exams.preview.emptyTitle' | transloco"
                [body]="'exams.preview.emptyBody' | transloco"
              />
            }
          }
          @case ('results') {
            <app-exam-results [examId]="a.id" [assignment]="true" />
          }
        }
      }
    </div>
  `,
})
export class AssignmentEditorPage implements OnInit {
  private readonly api = inject(AssignmentsApi);
  private readonly exams = inject(ExamsApi);
  private readonly workspace = inject(WorkspaceContext);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  /** Route parameter (component input binding). */
  readonly assignmentId = input.required<string>();

  protected readonly canEdit = this.workspace.can('content.course.edit');
  protected readonly canPublish = this.workspace.can('content.lesson.publish');
  protected readonly canGrade = this.workspace.can('assessment.grade');
  protected readonly canSeeResults = this.workspace.can('assessment.result.view');

  protected readonly assignment = signal<AssignmentDetail | null>(null);
  /** The questions of a questions assignment, kept like an exam's. */
  protected readonly exam = signal<ExamDetail | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly saved = signal(false);
  protected readonly tab = signal<Tab>('settings');
  protected readonly notice = signal<string | null>(null);
  protected readonly fieldErrors = signal<Record<string, string>>({});
  protected readonly formError = signal<string | null>(null);
  protected readonly when = { dateStyle: 'medium', timeStyle: 'short' } as const;

  /** For questions, their points as they are now. */
  protected readonly marks = computed(
    () => this.exam()?.totalPoints ?? this.assignment()?.maxScore ?? 0,
  );
  protected readonly settingsView = computed(() => {
    const a = this.assignment();
    return a && { ...a, maxScore: this.marks() };
  });

  protected readonly tabs = computed<SegmentOption<Tab>[]>(() => {
    this.language.lang();
    const questions = this.assignment()?.type === 'QUESTIONS';
    const tabs: Tab[] = questions ? ['questions', 'settings', 'preview'] : ['settings'];
    if (questions && this.canSeeResults) tabs.push('results');
    if (!questions && this.canGrade) tabs.push('handIns');
    return tabs.map((value) => ({
      value,
      label: this.transloco.translate(`assignments.tabs.${value}`),
    }));
  });
  protected readonly stats = computed(() => {
    const h = this.assignment()?.handIns;
    if (!h) return [];
    return [
      { key: 'total', value: h.total },
      { key: 'waiting', value: h.waiting },
      { key: 'late', value: h.late },
    ];
  });

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(!this.assignment());
    this.loadError.set(null);
    try {
      const first = !this.assignment();
      const a = await this.api.get(this.assignmentId());
      this.exam.set(a.type === 'QUESTIONS' ? await this.exams.get(a.id) : null);
      this.assignment.set(a);
      if (first && a.type === 'QUESTIONS') this.tab.set('questions');
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected async save(fields: AssignmentSettingsFields): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.saved.set(false);
    this.fieldErrors.set({});
    this.formError.set(null);
    this.notice.set(null);
    try {
      const current = this.assignment()!;
      const saved = await this.api.save(current.id, current.version, fields);
      // A new type brings its own tabs (M3.5b).
      if (saved.type !== current.type) {
        this.exam.set(saved.type === 'QUESTIONS' ? await this.exams.get(saved.id) : null);
        this.tab.set(saved.type === 'QUESTIONS' ? 'questions' : 'settings');
      }
      this.assignment.set(saved);
      this.saved.set(true);
      setTimeout(() => this.saved.set(false), 2000);
    } catch (e) {
      const error = toApiError(e);
      if (error.code === 'VERSION_CONFLICT') {
        await this.load();
        this.notice.set('courses.changedElsewhere');
      } else if (error.fieldErrors.length) {
        this.fieldErrors.set(Object.fromEntries(error.fieldErrors.map((f) => [f.field, f.code])));
      } else {
        this.formError.set(error.messageKey);
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected released(item: LessonOutline): void {
    this.assignment.update((a) => (a ? { ...a, item } : a));
  }
}
