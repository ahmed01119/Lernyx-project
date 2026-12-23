import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { passMark, type StudentExam } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { PublicFrame } from '../public/public-frame';
import { TakeApi } from './take.api';

/**
 * An exam's page for a student, /t/:slug/c/:courseId/e/:examId (M3.2): what it holds, when it
 * opens and closes, the attempts so far with their marks, and the button that starts or resumes.
 */
@Component({
  selector: 'app-student-exam-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    LxNumberPipe,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    PublicFrame,
  ],
  host: { class: 'block' },
  template: `
    <app-public-frame>
      @if (loading() && !exam()) {
        <section class="mx-auto mt-4 w-full max-w-3xl rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      } @else if (missing()) {
        <section class="mx-auto mt-10 w-full max-w-3xl rounded-card bg-card shadow-card">
          <app-empty-state
            icon="exam"
            [title]="'exams.take.missing' | transloco"
            [body]="'exams.take.missingBody' | transloco"
          >
            <a appButton variant="ink" size="sm" [routerLink]="['/t', slug(), 'c', courseId()]">{{
              'learn.toCourse' | transloco
            }}</a>
          </app-empty-state>
        </section>
      } @else if (loadError(); as e) {
        <section class="mx-auto mt-10 w-full max-w-3xl rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (exam(); as x) {
        <div class="mx-auto flex w-full max-w-3xl flex-col gap-4">
          <a
            [routerLink]="['/t', slug(), 'c', x.course.id]"
            class="mt-2 flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
          >
            <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" /><bdi>{{
              x.course.title
            }}</bdi>
          </a>

          @if (x.preview) {
            <p
              class="m-0 flex items-center gap-2 rounded-row bg-card px-4 py-2.5 text-caption text-muted shadow-card"
            >
              <app-icon name="eye" [size]="16" />{{ 'exams.take.previewNote' | transloco }}
            </p>
          }

          <header class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card">
            <div class="flex flex-col gap-1">
              <span class="text-caption text-muted"
                ><bdi>{{ x.unitTitle }}</bdi></span
              >
              <h1 class="m-0 text-title font-semibold break-words">
                <bdi>{{ x.title }}</bdi>
              </h1>
            </div>
            <div class="num flex flex-wrap gap-2 text-caption">
              <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
                <app-icon name="exam" [size]="14" />{{
                  x.questionCount | lxCount: 'exams.questionCount'
                }}
              </span>
              <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
                <app-icon name="star" [size]="14" />{{
                  x.totalPoints | lxCount: 'exams.pointCount'
                }}
              </span>
              <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
                <app-icon name="clock" [size]="14" />{{
                  x.durationMinutes
                    ? (x.durationMinutes | lxCount: 'exams.minuteCount')
                    : ('exams.noTimeLimit' | transloco)
                }}
              </span>
              <span class="flex items-center gap-1.5 rounded-full bg-row px-3 py-1">
                <app-icon name="rewind" [size]="14" />{{
                  x.maxAttempts | lxCount: 'exams.attemptCount'
                }}
              </span>
            </div>
            @if (x.instructions) {
              <p class="m-0 text-body whitespace-pre-line text-muted">
                <bdi>{{ x.instructions }}</bdi>
              </p>
            }
            <ul class="m-0 flex list-none flex-col gap-1.5 p-0 text-caption text-muted">
              @if (x.opensAt) {
                <li class="flex items-center gap-2">
                  <app-icon name="calendar" [size]="14" />
                  <span class="num">{{
                    'exams.take.opensAt' | transloco: { when: (x.opensAt | lxDate: when) }
                  }}</span>
                </li>
              }
              @if (x.closesAt) {
                <li class="flex items-center gap-2">
                  <app-icon name="lock" [size]="14" />
                  <span class="num">{{
                    'exams.take.closesAt' | transloco: { when: (x.closesAt | lxDate: when) }
                  }}</span>
                </li>
              }
              @if (x.passPercent) {
                <li class="flex items-center gap-2">
                  <app-icon name="flag" [size]="14" />
                  <span class="num">{{
                    'exams.take.passRule'
                      | transloco
                        : {
                            p: (x.passPercent | lxNumber),
                            n: (passMarkOf(x) | lxNumber),
                            total: (x.totalPoints | lxNumber),
                          }
                  }}</span>
                </li>
              }
              <li class="flex items-center gap-2">
                <app-icon name="eye" [size]="14" />{{
                  'exams.take.revealRule.' + x.reveal | transloco
                }}
              </li>
              @if (x.durationMinutes) {
                <li class="flex items-center gap-2">
                  <app-icon name="clock" [size]="14" />{{ 'exams.take.timerNote' | transloco }}
                </li>
              }
            </ul>

            <div class="flex flex-wrap items-center gap-3 border-t border-line pt-4">
              @if (x.locked) {
                <span class="flex flex-1 items-center gap-2 text-caption text-muted">
                  <app-icon name="lock" [size]="16" />{{ 'exams.take.locked' | transloco }}
                </span>
                <a
                  appButton
                  variant="ink"
                  size="sm"
                  [routerLink]="['/t', slug(), 'c', x.course.id]"
                  >{{ 'learn.toCourse' | transloco }}</a
                >
              } @else if (x.waitsFor && !x.openAttemptId) {
                <!-- A fixed order (M3.4): something before the exam is not finished. -->
                <span class="flex flex-1 items-center gap-2 text-caption text-muted">
                  <app-icon name="lock" [size]="16" /><span>{{
                    (x.waitsFor.kind === 'EXAM' ? 'learn.order.bodyExam' : 'learn.order.bodyLesson')
                      | transloco: { title: x.waitsFor.title }
                  }}</span>
                </span>
                <a
                  appButton
                  variant="ink"
                  size="sm"
                  [routerLink]="[
                    '/t',
                    slug(),
                    'c',
                    x.course.id,
                    x.waitsFor.kind === 'EXAM' ? 'e' : 'l',
                    x.waitsFor.id,
                  ]"
                  >{{
                    (x.waitsFor.kind === 'EXAM' ? 'learn.order.toExam' : 'learn.order.toLesson')
                      | transloco
                  }}</a
                >
              } @else if (x.canStart) {
                <button
                  appButton
                  type="button"
                  variant="accent"
                  [loading]="starting()"
                  (click)="start()"
                >
                  <app-icon name="exam" [size]="16" />{{
                    (x.openAttemptId ? 'exams.take.resume' : 'exams.take.start') | transloco
                  }}
                </button>
                @if (!x.openAttemptId && x.maxAttempts > 1) {
                  <span class="num text-caption text-muted">{{
                    'exams.take.attemptsLeft'
                      | transloco: { n: (x.maxAttempts - x.attempts.length | lxNumber) }
                  }}</span>
                }
              } @else if (!x.preview) {
                <span class="flex items-center gap-2 text-caption text-muted">
                  <app-icon [name]="reasonIcon()" [size]="16" />
                  <span class="num">{{
                    reason() | transloco: { when: (x.opensAt | lxDate: when) }
                  }}</span>
                </span>
              }
            </div>
            @if (actionError(); as e) {
              <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
            }
          </header>

          @if (x.attempts.length) {
            <section class="flex flex-col gap-3 rounded-card bg-card p-6 shadow-card">
              <div class="flex items-baseline justify-between gap-3">
                <h2 class="m-0 text-heading font-semibold">
                  {{ 'exams.take.myAttempts' | transloco }}
                </h2>
                @if (x.bestScore !== null) {
                  <span class="num text-caption text-muted">{{
                    'exams.take.best'
                      | transloco
                        : { score: (x.bestScore | lxNumber), max: (x.totalPoints | lxNumber) }
                  }}</span>
                }
              </div>
              <ol class="m-0 flex list-none flex-col gap-2 p-0">
                @for (a of x.attempts; track a.id) {
                  <li class="flex flex-wrap items-center gap-3 rounded-row bg-row px-4 py-3">
                    <span class="num text-caption font-semibold">{{
                      'exams.take.attemptN' | transloco: { n: (a.number | lxNumber) }
                    }}</span>
                    <span class="num flex-1 text-caption text-muted">{{
                      a.startedAt | lxDate: when
                    }}</span>
                    @if (a.submittedAt) {
                      @if (a.passed !== null) {
                        <span
                          class="rounded-full px-2.5 py-0.5 text-tag font-medium"
                          [class]="
                            a.passed
                              ? 'bg-positive-soft text-positive'
                              : 'bg-accent-soft text-accent-text'
                          "
                          >{{
                            (a.passed ? 'exams.take.passed' : 'exams.take.failed') | transloco
                          }}</span
                        >
                      }
                      @if (a.pendingEssays) {
                        <span
                          class="rounded-full bg-card px-2.5 py-0.5 text-tag font-medium text-muted"
                          >{{ 'exams.take.pending' | transloco }}</span
                        >
                      }
                      <span class="num text-body font-semibold"
                        >{{ a.score | lxNumber }}
                        <span class="text-caption font-normal text-muted"
                          >/ {{ a.maxScore | lxNumber }}</span
                        ></span
                      >
                      <a
                        appButton
                        variant="ghost"
                        size="sm"
                        [routerLink]="['/t', slug(), 'c', x.course.id, 'e', x.id, 'r', a.id]"
                        >{{ 'exams.take.viewResult' | transloco }}</a
                      >
                    } @else {
                      <span class="text-caption font-medium text-positive">{{
                        'exams.take.going' | transloco
                      }}</span>
                    }
                  </li>
                }
              </ol>
            </section>
          }
        </div>
      }
    </app-public-frame>
  `,
})
export class StudentExamPage {
  private readonly api = inject(TakeApi);
  private readonly router = inject(Router);

  /** Route parameters. */
  readonly slug = input.required<string>();
  readonly courseId = input.required<string>();
  readonly examId = input.required<string>();

  protected readonly exam = signal<StudentExam | null>(null);
  protected readonly loading = signal(true);
  protected readonly missing = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly starting = signal(false);
  protected readonly when = { dateStyle: 'medium', timeStyle: 'short' } as const;
  protected readonly passMarkOf = (x: StudentExam) => passMark(x.totalPoints, x.passPercent);

  /** Why the exam cannot be started now. */
  protected readonly reason = computed(() => {
    const x = this.exam();
    if (!x) return '';
    if (x.state === 'NOT_OPEN') return 'exams.take.notOpen';
    if (x.state === 'CLOSED') return 'exams.take.closed';
    // Asked for the right answers (D90).
    if (x.answersSeen && x.attempts.length < x.maxAttempts) return 'exams.take.answersSeen';
    return 'exams.take.used';
  });
  protected readonly reasonIcon = computed(() =>
    this.exam()?.state === 'NOT_OPEN' ? 'calendar' : 'lock',
  );

  constructor() {
    effect(() => {
      void [this.slug(), this.examId()];
      untracked(() => void this.load());
    });
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.missing.set(false);
    this.loadError.set(null);
    try {
      const exam = await this.api.exam(this.slug(), this.examId());
      this.exam.set(exam);
      document.title = `${exam.title} · ${exam.course.title}`;
    } catch (e) {
      const error = toApiError(e);
      this.exam.set(null);
      if (error.status === 404 || error.status === 400) this.missing.set(true);
      else this.loadError.set(error.messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected async start(): Promise<void> {
    const x = this.exam();
    if (!x) return;
    this.starting.set(true);
    this.actionError.set(null);
    try {
      const attempt = await this.api.start(this.slug(), x.id);
      await this.router.navigate(['/t', this.slug(), 'c', x.course.id, 'e', x.id, 'a', attempt.id]);
    } catch (e) {
      this.actionError.set(toApiError(e).messageKey);
      void this.load();
    } finally {
      this.starting.set(false);
    }
  }
}
