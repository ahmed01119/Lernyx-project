import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { AttemptAnswer, AttemptQuestion, AttemptView } from '@edu/shared';
import { ESSAY_MAX_CHARS } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { PublicFrame } from '../public/public-frame';
import { AnswerSync } from './answer-sync';
import { TakeApi } from './take.api';

/** Under this, the clock turns red. */
const HURRY_SECONDS = 60;

/**
 * Sitting an exam, /t/:slug/c/:courseId/e/:examId/a/:attemptId (M3.2). The server keeps the time;
 * the clock here follows it, corrected for the device's own clock. Every choice is saved at once,
 * and kept on the device while the connection is down. When the time ends the attempt is submitted
 * with what was saved; leaving the tab is told to the teacher.
 */
@Component({
  selector: 'app-attempt-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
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
      @if (loading() && !view()) {
        <section class="mx-auto mt-4 w-full max-w-3xl rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="6" />
        </section>
      } @else if (missing()) {
        <section class="mx-auto mt-10 w-full max-w-3xl rounded-card bg-card shadow-card">
          <app-empty-state
            icon="exam"
            [title]="'exams.take.missing' | transloco"
            [body]="'exams.take.missingBody' | transloco"
          >
            <a appButton variant="ink" size="sm" [routerLink]="examLink()">{{
              'exams.take.backToExam' | transloco
            }}</a>
          </app-empty-state>
        </section>
      } @else if (loadError(); as e) {
        <section class="mx-auto mt-10 w-full max-w-3xl rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (view(); as v) {
        <div class="mx-auto flex w-full max-w-3xl flex-col gap-4 pb-10">
          <!-- The bar stays in sight: time left, what is answered, whether it is saved. -->
          <header
            class="sticky top-[calc(0.5rem+var(--lx-safe-top,0px))] z-10 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card bg-card px-5 py-3 shadow-card"
          >
            <h1 class="m-0 min-w-0 flex-1 truncate text-body font-semibold">
              <bdi>{{ v.title }}</bdi>
            </h1>
            <span class="num text-caption text-muted">{{
              'exams.take.answered'
                | transloco
                  : { n: (answeredCount() | lxNumber), total: (v.questions.length | lxNumber) }
            }}</span>
            <span
              class="flex items-center gap-1.5 text-caption"
              [class]="statusTone()"
              role="status"
              aria-live="polite"
            >
              <span class="size-2 rounded-full bg-current"></span>
              {{ 'exams.take.sync.' + sync()?.status() | transloco }}
            </span>
            @if (showClock()) {
              <span
                class="num flex items-center gap-1.5 rounded-full px-3 py-1 text-body font-semibold tabular-nums"
                [class]="hurry() ? 'bg-accent text-on-accent' : 'bg-row text-fg'"
                [attr.aria-label]="'exams.take.timeLeft' | transloco"
              >
                <app-icon name="clock" [size]="15" />{{ clock() }}
              </span>
            }
          </header>

          @if (v.assignment && v.deadlineAt) {
            <p class="m-0 flex items-center gap-2 px-1 text-caption text-muted">
              <app-icon name="clock" [size]="14" />{{ 'assignments.q.autoSend' | transloco }}
            </p>
          }

          @if (sync()?.status() === 'offline') {
            <p
              class="m-0 rounded-row bg-accent-soft px-4 py-2.5 text-caption text-accent-text"
              role="alert"
            >
              {{ 'exams.take.offlineNote' | transloco }}
            </p>
          }

          @for (q of v.questions; track q.id; let i = $index) {
            <section
              class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card"
              [attr.id]="'q-' + q.id"
            >
              <div class="flex items-start justify-between gap-3">
                <span
                  class="num rounded-full px-2.5 py-0.5 text-tag font-medium"
                  [class]="isAnswered(q) ? 'bg-ink text-on-ink' : 'bg-row text-muted'"
                >
                  {{ 'exams.questionN' | transloco: { n: (i + 1 | lxNumber) } }}
                </span>
                <span class="num text-caption text-muted">{{
                  q.points | lxCount: 'exams.pointCount'
                }}</span>
              </div>
              <p class="m-0 text-body whitespace-pre-line">
                <bdi>{{ q.body }}</bdi>
              </p>
              @if (q.imageUrl) {
                <img
                  [src]="q.imageUrl"
                  alt=""
                  class="max-h-80 max-w-full self-start rounded-row border border-line bg-white object-contain"
                />
              }
              @switch (q.kind) {
                @case ('ESSAY') {
                  <textarea
                    class="lx-input"
                    rows="5"
                    [maxLength]="essayMax"
                    [value]="answerOf(q)?.text ?? ''"
                    [placeholder]="'exams.take.essay' | transloco"
                    [attr.aria-label]="'exams.questionN' | transloco: { n: i + 1 }"
                    [disabled]="locked()"
                    (input)="write(q, $any($event.target).value)"
                  ></textarea>
                }
                @case ('TRUE_FALSE') {
                  <div class="flex gap-2" role="radiogroup">
                    @for (value of [true, false]; track value) {
                      <label
                        class="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-row border border-line px-4 py-2.5 text-body has-checked:border-transparent has-checked:bg-ink has-checked:text-on-ink has-focus-visible:ring-2 has-focus-visible:ring-ink sm:flex-none sm:px-8"
                      >
                        <input
                          type="radio"
                          class="sr-only"
                          [name]="'q-' + q.id"
                          [checked]="answerOf(q)?.answer === value"
                          [disabled]="locked()"
                          (change)="decide(q, value)"
                        />
                        {{ (value ? 'exams.true' : 'exams.false') | transloco }}
                      </label>
                    }
                  </div>
                }
                @default {
                  @if (q.kind === 'MULTIPLE') {
                    <span class="text-caption text-muted">{{
                      'exams.preview.pickAll' | transloco
                    }}</span>
                  }
                  <div class="flex flex-col gap-2">
                    @for (o of q.options; track o.id) {
                      <label
                        class="flex cursor-pointer items-center gap-3 rounded-row border border-line px-4 py-2.5 text-body has-checked:border-transparent has-checked:bg-ink has-checked:text-on-ink"
                      >
                        <input
                          [type]="q.kind === 'MULTIPLE' ? 'checkbox' : 'radio'"
                          class="size-4 flex-none accent-current"
                          [name]="'q-' + q.id"
                          [checked]="answerOf(q)?.optionIds?.includes(o.id)"
                          [disabled]="locked()"
                          (change)="pick(q, o.id, $any($event.target).checked)"
                        />
                        <bdi>{{ o.body }}</bdi>
                      </label>
                    }
                  </div>
                }
              }
            </section>
          }

          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            @if (confirming()) {
              <p class="m-0 text-body font-medium">
                {{ (v.assignment ? 'assignments.q.confirm' : 'exams.take.confirm') | transloco }}
              </p>
              @if (unanswered().length) {
                <p class="m-0 text-caption text-accent-text">
                  {{ 'exams.take.unanswered' | transloco }}
                  @for (n of unanswered(); track n; let last = $last) {
                    <a class="num text-accent-text" [href]="'#q-' + v.questions[n - 1].id">{{
                      n | lxNumber
                    }}</a>{{ last ? '' : '، ' }}
                  }
                </p>
              }
              <div class="flex flex-wrap gap-2">
                <button
                  appButton
                  type="button"
                  variant="accent"
                  [loading]="submitting()"
                  (click)="submit(false)"
                >
                  <app-icon name="check" [size]="16" />{{ 'exams.take.submitNow' | transloco }}
                </button>
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  [disabled]="submitting()"
                  (click)="confirming.set(false)"
                >
                  {{ 'exams.take.keepGoing' | transloco }}
                </button>
              </div>
            } @else {
              <button
                appButton
                type="button"
                variant="ink"
                class="self-start"
                [disabled]="locked()"
                (click)="confirming.set(true)"
              >
                {{ (v.assignment ? 'assignments.q.submit' : 'exams.take.submit') | transloco }}
              </button>
            }
            @if (timeUp()) {
              <p class="m-0 text-caption text-muted" role="status">
                {{ 'exams.take.timeUp' | transloco }}
              </p>
            }
            @if (actionError(); as e) {
              <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
            }
          </section>
        </div>
      }
    </app-public-frame>
  `,
})
export class AttemptPage {
  private readonly api = inject(TakeApi);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  /** Route parameters. */
  readonly slug = input.required<string>();
  readonly courseId = input.required<string>();
  readonly examId = input.required<string>();
  readonly attemptId = input.required<string>();

  protected readonly essayMax = ESSAY_MAX_CHARS;
  protected readonly view = signal<AttemptView | null>(null);
  protected readonly sync = signal<AnswerSync | null>(null);
  protected readonly loading = signal(true);
  protected readonly missing = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly confirming = signal(false);
  protected readonly submitting = signal(false);
  protected readonly timeUp = signal(false);
  /** The server's clock minus this device's, at loading. */
  private offsetMs = 0;
  private readonly now = signal(Date.now());
  private ticker: ReturnType<typeof setInterval> | null = null;

  /** Back to the exam, or to the questions assignment (M3.5b). */
  protected readonly examLink = computed(() => [
    '/t',
    this.slug(),
    'c',
    this.courseId(),
    this.view()?.assignment ? 'h' : 'e',
    this.examId(),
  ]);

  protected readonly secondsLeft = computed(() => {
    const deadline = this.view()?.deadlineAt;
    if (!deadline) return null;
    return Math.max(0, Math.ceil((Date.parse(deadline) - this.now() - this.offsetMs) / 1000));
  });
  /** An assignment's due time may be days away: its clock shows in the last hour only. */
  protected readonly showClock = computed(() => {
    const left = this.secondsLeft();
    return left !== null && (!this.view()?.assignment || left <= 3600);
  });
  protected readonly hurry = computed(() => (this.secondsLeft() ?? Infinity) <= HURRY_SECONDS);
  protected readonly clock = computed(() => {
    const s = this.secondsLeft() ?? 0;
    const pad = (n: number) => String(n).padStart(2, '0');
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
  });
  /** No more changes: the time ended, the server closed it, or it is being submitted. */
  protected readonly locked = computed(
    () => this.timeUp() || this.submitting() || this.sync()?.status() === 'finished',
  );

  protected readonly answeredCount = computed(
    () => this.view()?.questions.filter((q) => this.isAnswered(q)).length ?? 0,
  );
  protected readonly unanswered = computed(() =>
    (this.view()?.questions ?? []).flatMap((q, i) => (this.isAnswered(q) ? [] : [i + 1])),
  );
  protected readonly statusTone = computed(() => {
    const status = this.sync()?.status();
    if (status === 'offline' || status === 'finished') return 'text-accent-text';
    if (status === 'saving') return 'text-muted';
    return 'text-positive';
  });

  constructor() {
    effect(() => {
      void [this.slug(), this.attemptId()];
      untracked(() => void this.load());
    });
    // The server closed the attempt (time and grace passed): show what was kept.
    effect(() => {
      if (this.sync()?.status() === 'finished')
        untracked(() => void this.toResult(!!this.view()?.assignment));
    });
    const online = () => this.sync()?.online();
    const leave = () => {
      // Leaving the page counts in an exam only, not in homework.
      const v = this.view();
      if (document.visibilityState === 'hidden' && v && !v.assignment && !this.locked()) {
        this.api.away(this.slug(), this.attemptId());
      }
    };
    const warn = (event: BeforeUnloadEvent) => {
      if (this.sync()?.waiting) event.preventDefault();
    };
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('beforeunload', warn);
    this.destroyRef.onDestroy(() => {
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', leave);
      window.removeEventListener('beforeunload', warn);
      if (this.ticker) clearInterval(this.ticker);
      this.sync()?.destroy();
    });
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.missing.set(false);
    this.loadError.set(null);
    try {
      const view = await this.api.attempt(this.slug(), this.attemptId());
      if (view.submitted) {
        await this.toResult(view.assignment);
        return;
      }
      this.offsetMs = Date.parse(view.serverNow) - Date.now();
      this.sync()?.destroy();
      const sync = new AnswerSync(view.id, {
        send: (answers) => this.api.save(this.slug(), view.id, answers),
        isFinished: (e) => toApiError(e).code === 'ATTEMPT_FINISHED',
        store: localStorage,
      });
      sync.restore(view.answers);
      this.sync.set(sync);
      this.view.set(view);
      document.title = view.title;
      this.startClock();
    } catch (e) {
      const error = toApiError(e);
      if (error.status === 404 || error.status === 400) this.missing.set(true);
      else this.loadError.set(error.messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected answerOf(q: AttemptQuestion): AttemptAnswer | undefined {
    return this.sync()?.answers()[q.id];
  }

  protected isAnswered(q: AttemptQuestion): boolean {
    const a = this.answerOf(q);
    if (!a) return false;
    if (q.kind === 'ESSAY') return !!a.text.trim();
    if (q.kind === 'TRUE_FALSE') return a.answer !== null;
    return a.optionIds.length > 0;
  }

  protected pick(q: AttemptQuestion, optionId: string, checked: boolean): void {
    const current = this.answerOf(q)?.optionIds ?? [];
    const optionIds =
      q.kind === 'SINGLE'
        ? [optionId]
        : checked
          ? [...new Set([...current, optionId])]
          : current.filter((id) => id !== optionId);
    this.sync()?.set({ questionId: q.id, optionIds, answer: null, text: '' });
  }

  protected decide(q: AttemptQuestion, value: boolean): void {
    this.sync()?.set({ questionId: q.id, optionIds: [], answer: value, text: '' });
  }

  protected write(q: AttemptQuestion, text: string): void {
    this.sync()?.set({ questionId: q.id, optionIds: [], answer: null, text });
  }

  /** Sends what waits, then submits. On a timer, keeps trying until the server answers. */
  protected async submit(byTimer: boolean): Promise<void> {
    const sync = this.sync();
    if (!sync || this.submitting()) return;
    this.submitting.set(true);
    this.actionError.set(null);
    try {
      await sync.flush();
      await this.api.submit(this.slug(), this.attemptId());
      sync.done();
      await this.toResult(!!this.view()?.assignment);
    } catch (e) {
      const error = toApiError(e);
      this.actionError.set(error.messageKey);
      if (byTimer) setTimeout(() => void this.submit(true), 5000);
    } finally {
      this.submitting.set(false);
    }
  }

  private startClock(): void {
    if (this.ticker) clearInterval(this.ticker);
    if (!this.view()?.deadlineAt) return;
    this.ticker = setInterval(() => {
      this.now.set(Date.now());
      if (this.secondsLeft() === 0 && !this.timeUp()) {
        this.timeUp.set(true);
        this.confirming.set(false);
        void this.submit(true);
      }
    }, 1000);
  }

  /** To the result; a questions assignment goes back to its page, which shows what was sent. */
  private async toResult(assignment: boolean): Promise<void> {
    this.sync()?.done();
    const base = ['/t', this.slug(), 'c', this.courseId()];
    await this.router.navigate(
      assignment
        ? [...base, 'h', this.examId()]
        : [...base, 'e', this.examId(), 'r', this.attemptId()],
      { replaceUrl: true },
    );
  }
}
