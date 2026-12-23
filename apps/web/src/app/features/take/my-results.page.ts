import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MyResult } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { ResultsApi } from '../exams/results.api';

/**
 * "My results", /learn/results (M3.3b): the best mark of every exam sat and every assignment
 * handed in (M3.5b), with every teacher. A questions assignment's mark waits for its due time.
 */
@Component({
  selector: 'app-my-results-page',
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
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'myResults.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'myResults.subtitle' | transloco }}</p>
      </div>
      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (!results()) {
        <section class="rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      } @else if (results(); as list) {
        @if (!list.length) {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="exam"
              [title]="'myResults.none' | transloco"
              [body]="'myResults.noneBody' | transloco"
            >
              <a appButton variant="ink" size="sm" routerLink="/learn/library">{{
                'nav.library' | transloco
              }}</a>
            </app-empty-state>
          </section>
        } @else {
          <ul class="m-0 grid list-none gap-3 p-0 md:grid-cols-2">
            @for (r of list; track r.examId) {
              <li>
                <a
                  class="flex h-full flex-col gap-3 rounded-card bg-card p-5 text-fg no-underline shadow-card transition-transform hover:-translate-y-0.5"
                  [routerLink]="link(r)"
                >
                  <div class="flex items-start gap-4">
                    <span
                      class="relative grid size-16 flex-none place-items-center rounded-full"
                      [style.background]="ring(r)"
                    >
                      <span class="grid size-12 place-items-center rounded-full bg-card">
                        @if (r.best === null) {
                          <app-icon name="clock" [size]="20" class="text-muted" />
                        } @else {
                          <span class="num text-body font-semibold">{{ r.best | lxNumber }}</span>
                        }
                      </span>
                    </span>
                    <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span class="text-body font-semibold break-words"
                        ><bdi>{{ r.title }}</bdi></span
                      >
                      <span class="truncate text-caption text-muted"
                        ><bdi>{{ r.course.title }}</bdi> · <bdi>{{ r.teacher.name }}</bdi></span
                      >
                      <span class="num text-caption text-muted">{{
                        'myResults.of' | transloco: { max: (r.maxScore | lxNumber) }
                      }}</span>
                    </span>
                  </div>
                  <div class="flex flex-wrap items-center gap-2 text-tag">
                    @if (r.kind === 'ASSIGNMENT') {
                      <span class="flex items-center gap-1 rounded-full bg-row px-2.5 py-0.5"
                        ><app-icon name="homework" [size]="12" />{{
                          'results.assignment' | transloco
                        }}</span
                      >
                    }
                    @if (r.late) {
                      <span class="rounded-full bg-accent-soft px-2.5 py-0.5 text-accent-text">{{
                        'assignments.late' | transloco
                      }}</span>
                    }
                    @if (r.hiddenUntil) {
                      <span class="num rounded-full bg-row px-2.5 py-0.5 text-muted">{{
                        'results.hiddenUntil' | transloco: { when: (r.hiddenUntil | lxDate: day) }
                      }}</span>
                    }
                    @if (r.passed !== null) {
                      <span
                        class="rounded-full px-2.5 py-0.5 font-medium"
                        [class]="
                          r.passed
                            ? 'bg-positive-soft text-positive'
                            : 'bg-accent-soft text-accent-text'
                        "
                        >{{ (r.passed ? 'exams.take.passed' : 'results.failed') | transloco }}</span
                      >
                    }
                    @if (r.pendingEssays) {
                      <span class="rounded-full bg-row px-2.5 py-0.5 text-muted">{{
                        'exams.take.pending' | transloco
                      }}</span>
                    }
                    @if (r.kind === 'EXAM') {
                      <span class="num text-muted">{{
                        r.attempts | lxCount: 'exams.attemptCount'
                      }}</span>
                    }
                    <span class="num ms-auto text-muted">{{
                      r.lastSubmittedAt | lxDate: day
                    }}</span>
                  </div>
                </a>
              </li>
            }
          </ul>
        }
      }
    </div>
  `,
})
export class MyResultsPage implements OnInit {
  private readonly api = inject(ResultsApi);

  protected readonly results = signal<MyResult[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly day = { dateStyle: 'medium' } as const;

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.results.set(await this.api.mine());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  /** An exam opens its best attempt; an assignment opens its page. */
  protected link(r: MyResult): string[] {
    const base = ['/t', r.teacher.slug, 'c', r.course.id];
    return r.kind === 'EXAM' && r.bestAttemptId
      ? [...base, 'e', r.examId, 'r', r.bestAttemptId]
      : [...base, 'h', r.examId];
  }

  protected ring(r: MyResult): string {
    const share = r.maxScore && r.best !== null ? (r.best / r.maxScore) * 100 : 0;
    return `conic-gradient(var(--lx-ink) ${share}%, var(--lx-row) 0)`;
  }
}
