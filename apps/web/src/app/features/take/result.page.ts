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
import { RouterLink } from '@angular/router';
import { AskHelp } from '../help/ask-help';
import { FaqList } from '../help/faq-list';
import { type AttemptResult, passMark, type ResultQuestion } from '@edu/shared';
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
 * A finished attempt, /t/:slug/c/:courseId/e/:examId/r/:attemptId (M3.2): the mark at once,
 * written answers waiting for the teacher, and the review once the teacher's reveal rule allows,
 * or when the student asks for it (D90). For a questions assignment (M3.5b) the mark waits for
 * the due time, and the links lead back to the assignment.
 */
@Component({
  selector: 'app-result-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AskHelp,
    FaqList,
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
      @if (loading() && !result()) {
        <section class="mx-auto mt-4 w-full max-w-3xl rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="4" />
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
      } @else if (result(); as r) {
        <div class="mx-auto flex w-full max-w-3xl flex-col gap-4 pb-10">
          <a
            [routerLink]="examLink()"
            class="mt-2 flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
          >
            <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" /><bdi>{{
              r.title
            }}</bdi>
          </a>

          <header class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card">
            <div class="flex flex-wrap items-center gap-5">
              @if (r.scoreHidden) {
                <span
                  class="flex size-16 flex-none items-center justify-center rounded-full bg-positive-soft text-positive"
                >
                  <app-icon name="check" [size]="28" [stroke]="2.4" />
                </span>
              } @else {
                <!-- The share of marks earned, as a ring around the mark. -->
                <div
                  class="relative grid size-28 flex-none place-items-center rounded-full"
                  [style.background]="ring()"
                  role="img"
                  [attr.aria-label]="
                    'exams.take.scoreOf'
                      | transloco: { score: (r.score | lxNumber), max: (r.maxScore | lxNumber) }
                  "
                >
                  <span class="grid size-22 place-items-center rounded-full bg-card">
                    <span class="num flex flex-col items-center leading-tight">
                      <span class="text-kpi font-semibold">{{ r.score | lxNumber }}</span>
                      <span class="text-caption text-muted">/ {{ r.maxScore | lxNumber }}</span>
                    </span>
                  </span>
                </div>
              }
              <div class="flex min-w-0 flex-1 flex-col gap-1">
                @if (!r.assignment) {
                  <span class="num text-caption text-muted">{{
                    'exams.take.attemptN' | transloco: { n: (r.number | lxNumber) }
                  }}</span>
                }
                <h1 class="m-0 text-title font-semibold">
                  {{ (r.assignment ? 'exams.take.sentTitle' : 'exams.take.submitted') | transloco }}
                </h1>
                <span class="num text-caption text-muted">{{ r.submittedAt | lxDate: when }}</span>
              </div>
            </div>
            <ul class="m-0 flex list-none flex-col gap-1.5 p-0 text-caption">
              @if (r.passPercent) {
                <li
                  class="flex items-center gap-2 font-medium"
                  [class]="
                    r.passed === null
                      ? 'text-muted'
                      : r.passed
                        ? 'text-positive'
                        : 'text-accent-text'
                  "
                >
                  <app-icon name="flag" [size]="14" />
                  <span class="num"
                    >{{
                      (r.passed === null
                        ? 'exams.take.passWaiting'
                        : r.passed
                          ? 'exams.take.passed'
                          : 'exams.take.failed'
                      ) | transloco
                    }}
                    ·
                    {{
                      'exams.take.passRule'
                        | transloco
                          : {
                              p: (r.passPercent | lxNumber),
                              n: (needed() | lxNumber),
                              total: (r.maxScore | lxNumber),
                            }
                    }}</span
                  >
                </li>
              }
              @if (r.pendingEssays) {
                <li class="flex items-center gap-2 text-fg">
                  <app-icon name="pencil" [size]="14" />
                  <span class="num">{{
                    'exams.take.pendingNote'
                      | transloco: { n: (r.pendingEssays | lxCount: 'exams.take.essayCount') }
                  }}</span>
                </li>
              }
              @if (r.byTimer) {
                <li class="flex items-center gap-2 text-muted">
                  <app-icon name="clock" [size]="14" />{{ 'exams.take.byTimer' | transloco }}
                </li>
              }
              @if (r.scoreHidden) {
                <li class="flex items-center gap-2 text-muted">
                  <app-icon name="clock" [size]="14" />
                  <span class="num">{{
                    'exams.take.scoreHidden' | transloco: { when: (r.revealAt | lxDate: when) }
                  }}</span>
                </li>
              } @else if (!r.revealed && !r.canRequest) {
                <li class="flex items-center gap-2 text-muted">
                  <app-icon name="eye" [size]="14" />
                  <span class="num">{{
                    (r.revealAt
                      ? 'exams.take.revealOn'
                      : r.reveal === 'NEVER'
                        ? 'exams.take.revealNever'
                        : 'exams.take.revealLater'
                    ) | transloco: { when: (r.revealAt | lxDate: when) }
                  }}</span>
                </li>
              }
            </ul>
            @if (r.canRequest) {
              <!-- Right answers on request (D90): asking ends the student's attempts. -->
              <div class="flex flex-col gap-3 rounded-row bg-row p-4">
                @if (confirming()) {
                  <p class="m-0 flex items-start gap-2 text-caption text-fg">
                    <app-icon name="flag" [size]="15" class="mt-0.5 flex-none" />
                    <span class="num">{{
                      'exams.take.request.warn'
                        | transloco
                          : { n: (r.attemptsLeft | lxCount: 'exams.take.attemptsLeftCount') }
                    }}</span>
                  </p>
                  <div class="flex flex-wrap gap-2">
                    <button
                      appButton
                      type="button"
                      variant="accent"
                      size="sm"
                      [loading]="requesting()"
                      (click)="request()"
                    >
                      {{ 'exams.take.request.go' | transloco }}
                    </button>
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      (click)="confirming.set(false)"
                    >
                      {{ 'common.cancel' | transloco }}
                    </button>
                  </div>
                } @else {
                  <span class="text-caption text-muted">{{
                    'exams.take.request.hint' | transloco
                  }}</span>
                  <button
                    appButton
                    type="button"
                    variant="outline"
                    size="sm"
                    class="self-start"
                    [loading]="requesting()"
                    (click)="ask()"
                  >
                    <app-icon name="eye" [size]="16" />{{ 'exams.take.request.button' | transloco }}
                  </button>
                }
                @if (requestError(); as e) {
                  <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
                }
              </div>
            }
          </header>

          @if (r.revealed) {
            <h2 class="m-0 mt-2 text-heading font-semibold">
              {{ 'exams.take.review' | transloco }}
            </h2>
            @for (q of r.questions; track q.id; let i = $index) {
              <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
                <div class="flex items-start justify-between gap-3">
                  <span
                    class="num rounded-full bg-row px-2.5 py-0.5 text-tag font-medium text-muted"
                  >
                    {{ 'exams.questionN' | transloco: { n: (i + 1 | lxNumber) } }}
                  </span>
                  <span
                    class="num rounded-full px-2.5 py-0.5 text-tag font-semibold"
                    [class]="tone(q)"
                  >
                    @if (q.earned === null) {
                      {{ 'exams.take.pending' | transloco }}
                    } @else {
                      {{ q.earned | lxNumber }} / {{ q.points | lxNumber }}
                    }
                  </span>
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
                    <p
                      class="m-0 rounded-row bg-row px-4 py-3 text-body whitespace-pre-line"
                      [class.text-muted]="!q.mine?.text"
                    >
                      <bdi>{{ q.mine?.text || ('exams.take.noAnswer' | transloco) }}</bdi>
                    </p>
                  }
                  @case ('TRUE_FALSE') {
                    <div class="flex flex-wrap gap-2">
                      @for (value of [true, false]; track value) {
                        <span
                          class="flex items-center gap-2 rounded-row border px-4 py-2 text-body"
                          [class]="choiceTone(value === q.answer, q.mine?.answer === value)"
                        >
                          @if (value === q.answer) {
                            <app-icon name="check" [size]="15" />
                          } @else if (q.mine?.answer === value) {
                            <app-icon name="close" [size]="15" />
                          }
                          {{ (value ? 'exams.true' : 'exams.false') | transloco }}
                        </span>
                      }
                    </div>
                  }
                  @default {
                    <div class="flex flex-col gap-2">
                      @for (o of q.options; track o.id) {
                        <span
                          class="flex items-center gap-3 rounded-row border px-4 py-2.5 text-body"
                          [class]="choiceTone(o.isCorrect, !!q.mine?.optionIds?.includes(o.id))"
                        >
                          <span class="flex size-4 flex-none items-center justify-center">
                            @if (o.isCorrect) {
                              <app-icon name="check" [size]="15" />
                            } @else if (q.mine?.optionIds?.includes(o.id)) {
                              <app-icon name="close" [size]="15" />
                            }
                          </span>
                          <bdi class="flex-1">{{ o.body }}</bdi>
                          @if (q.mine?.optionIds?.includes(o.id)) {
                            <span class="text-tag opacity-80">{{
                              'exams.take.yourChoice' | transloco
                            }}</span>
                          }
                        </span>
                      }
                    </div>
                  }
                }
                @if (q.note) {
                  <p
                    class="m-0 rounded-row bg-positive-soft px-4 py-3 text-caption whitespace-pre-line text-fg"
                  >
                    <span class="font-semibold">{{ 'exams.take.teacherNote' | transloco }} </span>
                    <bdi>{{ q.note }}</bdi>
                  </p>
                }
                @if (q.explanation) {
                  <p class="m-0 rounded-row bg-row px-4 py-3 text-caption whitespace-pre-line">
                    <span class="font-semibold">{{ 'exams.take.explanation' | transloco }} </span>
                    <bdi>{{ q.explanation }}</bdi>
                  </p>
                }
                @if (questionTargets().get(q.id); as target) {
                  <app-ask-help [slug]="slug()" [target]="target" label="help.askQuestion" />
                }
              </section>
            }
          }

          <!-- Help requests (M4.3): about the exam as a whole, review shown or not. -->
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <app-faq-list
              class="border-b border-line pb-3"
              [slug]="slug()"
              [where]="faqWhere()"
              [version]="r.revealed ? 1 : 0"
            />
            <app-ask-help [slug]="slug()" [target]="examTarget()" label="help.askExam" />
          </section>

          <div class="flex flex-wrap gap-2">
            <a appButton variant="ink" size="sm" [routerLink]="examLink()">{{
              (r.assignment ? 'exams.take.backToAssignment' : 'exams.take.backToExam') | transloco
            }}</a>
            <a appButton variant="ghost" size="sm" [routerLink]="['/t', slug(), 'c', courseId()]">{{
              'learn.toCourse' | transloco
            }}</a>
          </div>
        </div>
      }
    </app-public-frame>
  `,
})
export class ResultPage {
  private readonly api = inject(TakeApi);

  /** Route parameters. */
  readonly slug = input.required<string>();
  readonly courseId = input.required<string>();
  readonly examId = input.required<string>();
  readonly attemptId = input.required<string>();
  /** Made once per attempt and question, so a form keeps what was typed while the page updates. */
  protected readonly faqWhere = computed(() => ({ attemptId: this.attemptId() }));
  protected readonly examTarget = computed(() => ({
    kind: 'EXAM' as const,
    attemptId: this.attemptId(),
  }));
  protected readonly questionTargets = computed(
    () =>
      new Map(
        (this.result()?.questions ?? []).map((q) => [
          q.id,
          { kind: 'QUESTION' as const, attemptId: this.attemptId(), questionId: q.id },
        ]),
      ),
  );

  protected readonly result = signal<AttemptResult | null>(null);
  protected readonly loading = signal(true);
  protected readonly missing = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly when = { dateStyle: 'medium', timeStyle: 'short' } as const;

  protected readonly confirming = signal(false);
  protected readonly requesting = signal(false);
  protected readonly requestError = signal<string | null>(null);

  /** Back to the exam, or to the assignment its questions belong to (M3.5b). */
  protected readonly examLink = computed(() => [
    '/t',
    this.slug(),
    'c',
    this.courseId(),
    this.result()?.assignment ? 'h' : 'e',
    this.examId(),
  ]);

  protected readonly needed = computed(() => {
    const r = this.result();
    return r ? passMark(r.maxScore, r.passPercent) : null;
  });

  protected readonly ring = computed(() => {
    const r = this.result();
    const share = r && r.maxScore ? (r.score / r.maxScore) * 100 : 0;
    return `conic-gradient(var(--lx-positive) ${share}%, var(--lx-row) 0)`;
  });

  constructor() {
    effect(() => {
      void [this.slug(), this.attemptId()];
      untracked(() => void this.load());
    });
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.missing.set(false);
    this.loadError.set(null);
    try {
      const result = await this.api.result(this.slug(), this.attemptId());
      this.result.set(result);
      document.title = result.title;
    } catch (e) {
      const error = toApiError(e);
      if (error.status === 404 || error.status === 400) this.missing.set(true);
      else this.loadError.set(error.messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  /** With attempts left, asking is confirmed first: it ends them. */
  protected ask(): void {
    if (this.result()?.attemptsLeft) this.confirming.set(true);
    else void this.request();
  }

  protected async request(): Promise<void> {
    if (this.requesting()) return;
    this.requesting.set(true);
    this.requestError.set(null);
    try {
      this.result.set(await this.api.requestAnswers(this.slug(), this.attemptId()));
      this.confirming.set(false);
    } catch (e) {
      this.requestError.set(toApiError(e).messageKey);
    } finally {
      this.requesting.set(false);
    }
  }

  protected tone(q: ResultQuestion): string {
    if (q.earned === null) return 'bg-row text-muted';
    return q.earned >= q.points
      ? 'bg-positive-soft text-positive'
      : 'bg-accent-soft text-accent-text';
  }

  /** Right choices green; a wrong choice of the student red; the rest plain. */
  protected choiceTone(right: boolean, mine: boolean): string {
    if (right) return 'border-transparent bg-positive-soft text-positive';
    if (mine) return 'border-transparent bg-accent-soft text-accent-text';
    return 'border-line text-muted';
  }
}
