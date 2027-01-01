import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import type { GradingItem, GradingPage } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { HandInList } from '../assignments/hand-in-list';
import { GradeCard } from './grade-card';
import { GradingApi, type GradingFilter } from './grading.api';

type State = 'pending' | 'marked';
type Kind = 'answers' | 'handIns';

/**
 * Marking (M3.3a, M3.5a), /w/:slug/grading: written answers of exams, and assignments' hand-ins.
 * For each, what waits, oldest first; and what was marked, to change it.
 */
@Component({
  selector: 'app-grading-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxCountPipe,
    LxNumberPipe,
    Button,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    GradeCard,
    HandInList,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'grading.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">
          {{ (kind() === 'handIns' ? 'grading.subtitleHandIns' : 'grading.subtitle') | transloco }}
        </p>
      </div>

      <app-segmented
        class="w-full max-w-[360px]"
        [options]="kinds()"
        [label]="'grading.kinds.label' | transloco"
        [value]="kind()"
        (valueChange)="kind.set($event)"
      />

      @if (kind() === 'handIns') {
        <app-hand-in-list />
      } @else {
        <div class="flex flex-wrap items-center gap-3">
          <app-segmented
            class="w-full max-w-[320px]"
            [options]="tabs()"
            [label]="'grading.title' | transloco"
            [value]="filter().state"
            (valueChange)="change({ state: $event, page: 1 })"
          />
          @if (page(); as p) {
            @if (p.exams.length) {
              <label class="flex items-center gap-2 text-caption text-muted">
                {{ 'grading.byExam' | transloco }}
                <select
                  class="lx-input h-9 max-w-72"
                  (change)="change({ examId: $any($event.target).value || null, page: 1 })"
                >
                  <option value="">{{ 'grading.allExams' | transloco }}</option>
                  @for (e of p.exams; track e.id) {
                    <option [value]="e.id" [selected]="e.id === filter().examId">
                      {{ e.title }} · {{ e.courseTitle }} ({{ e.pending | lxNumber }})
                    </option>
                  }
                </select>
              </label>
            }
          }
        </div>

        @if (loadError(); as e) {
          <section class="rounded-card bg-card shadow-card">
            <app-error-state [messageKey]="e" (retry)="load()" />
          </section>
        } @else if (loading() && !page()) {
          <section class="rounded-card bg-card p-6 shadow-card">
            <app-skeleton-rows [rows]="5" />
          </section>
        } @else if (page(); as p) {
          @if (p.total) {
            <p class="num m-0 text-caption text-muted" aria-live="polite">
              {{
                p.total
                  | lxCount
                    : (filter().state === 'pending' ? 'grading.waiting' : 'grading.markedCount')
              }}
            </p>
          }
          <ul class="m-0 flex list-none flex-col gap-4 p-0">
            @for (a of p.items; track a.answerId) {
              <li><app-grade-card [item]="a" (marked)="onMarked($event)" /></li>
            } @empty {
              <li class="rounded-card bg-card shadow-card">
                <app-empty-state
                  icon="check"
                  [title]="
                    (filter().state === 'pending' ? 'grading.allDone' : 'grading.noneMarked')
                      | transloco
                  "
                  [body]="
                    (filter().state === 'pending'
                      ? 'grading.allDoneBody'
                      : 'grading.noneMarkedBody'
                    ) | transloco
                  "
                />
              </li>
            }
          </ul>
          @if (pages() > 1) {
            <nav class="flex items-center justify-center gap-3">
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                [disabled]="filter().page <= 1"
                (click)="change({ page: filter().page - 1 })"
              >
                {{ 'grading.previous' | transloco }}
              </button>
              <span class="num text-caption text-muted">{{
                'grading.pageOf'
                  | transloco: { n: (filter().page | lxNumber), total: (pages() | lxNumber) }
              }}</span>
              <button
                appButton
                type="button"
                variant="ghost"
                size="sm"
                [disabled]="filter().page >= pages()"
                (click)="change({ page: filter().page + 1 })"
              >
                {{ 'grading.next' | transloco }}
              </button>
            </nav>
          }
        }
      }
    </div>
  `,
})
export class MarkingPage implements OnInit {
  private readonly api = inject(GradingApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  protected readonly filter = signal<GradingFilter>({ examId: null, state: 'pending', page: 1 });
  protected readonly page = signal<GradingPage | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);
  /** Opens on hand-ins when the home links there (`?kind=handIns`). */
  protected readonly kind = signal<Kind>(
    inject(ActivatedRoute).snapshot.queryParamMap.get('kind') === 'handIns' ? 'handIns' : 'answers',
  );

  protected readonly kinds = computed<SegmentOption<Kind>[]>(() => {
    this.language.lang();
    return (['answers', 'handIns'] as const).map((value) => ({
      value,
      label: this.transloco.translate(`grading.kinds.${value}`),
    }));
  });

  protected readonly tabs = computed<SegmentOption<State>[]>(() => {
    this.language.lang();
    return (['pending', 'marked'] as const).map((value) => ({
      value,
      label: this.transloco.translate(`grading.tabs.${value}`),
    }));
  });
  protected readonly pages = computed(() => {
    const p = this.page();
    return p ? Math.max(1, Math.ceil(p.total / p.pageSize)) : 1;
  });

  ngOnInit(): void {
    void this.load();
  }

  protected change(patch: Partial<GradingFilter>): void {
    this.filter.update((f) => ({ ...f, ...patch }));
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      this.page.set(await this.api.queue(this.filter()));
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  /** A first marking leaves the waiting list; a change stays in the marked list. */
  protected onMarked(item: GradingItem): void {
    const waiting = this.filter().state === 'pending';
    this.page.update((p) => {
      if (!p) return p;
      if (!waiting) {
        return { ...p, items: p.items.map((i) => (i.answerId === item.answerId ? item : i)) };
      }
      return {
        ...p,
        items: p.items.filter((i) => i.answerId !== item.answerId),
        total: p.total - 1,
        exams: p.exams
          .map((e) => (e.id === item.examId ? { ...e, pending: e.pending - 1 } : e))
          .filter((e) => e.pending > 0),
      };
    });
    // The page emptied but more wait behind it.
    const p = this.page();
    if (waiting && p && !p.items.length && p.total > 0) void this.load();
  }
}
