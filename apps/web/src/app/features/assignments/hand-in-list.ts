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
import type { HandInItem, HandInPage } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AssignmentsApi, type HandInFilter } from './assignments.api';
import { HandInCard } from './hand-in-card';

type State = 'pending' | 'marked';

/**
 * Hand-ins to mark (M3.5a): what waits, oldest first, and what was marked, to change it. Across
 * the workspace's assignments (the marking page), or for one assignment (its page).
 */
@Component({
  selector: 'app-hand-in-list',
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
    HandInCard,
  ],
  host: { class: 'flex flex-col gap-5' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <app-segmented
        class="w-full max-w-[320px]"
        [options]="tabs()"
        [label]="'assignments.handIns' | transloco"
        [value]="filter().state"
        (valueChange)="change({ state: $event, page: 1 })"
      />
      @if (!assignmentId() && page(); as p) {
        @if (p.assignments.length) {
          <label class="flex items-center gap-2 text-caption text-muted">
            {{ 'assignments.byAssignment' | transloco }}
            <select
              class="lx-input h-9 max-w-72"
              (change)="change({ assignmentId: $any($event.target).value || null, page: 1 })"
            >
              <option value="">{{ 'assignments.allAssignments' | transloco }}</option>
              @for (a of p.assignments; track a.id) {
                <option [value]="a.id" [selected]="a.id === filter().assignmentId">
                  {{ a.title }} · {{ a.courseTitle }} ({{ a.pending | lxNumber }})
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
        <app-skeleton-rows [rows]="4" />
      </section>
    } @else if (page(); as p) {
      @if (p.total) {
        <p class="num m-0 text-caption text-muted" aria-live="polite">
          {{
            p.total
              | lxCount
                : (filter().state === 'pending'
                    ? 'assignments.waitingCount'
                    : 'assignments.markedCount')
          }}
        </p>
      }
      <ul class="m-0 flex list-none flex-col gap-4 p-0">
        @for (h of p.items; track h.id) {
          <li>
            <app-hand-in-card
              [item]="h"
              [showAssignment]="!assignmentId()"
              (marked)="onMarked($event)"
              (stale)="load()"
            />
          </li>
        } @empty {
          <li class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="check"
              [title]="
                (filter().state === 'pending' ? 'assignments.allDone' : 'assignments.noneMarked')
                  | transloco
              "
              [body]="
                (filter().state === 'pending'
                  ? 'assignments.allDoneBody'
                  : 'assignments.noneMarkedBody'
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
  `,
})
export class HandInList implements OnInit {
  private readonly api = inject(AssignmentsApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  /** One assignment's hand-ins; all of the workspace's without it. */
  readonly assignmentId = input<string | null>(null);
  /** A hand-in was marked for the first time. */
  readonly markedOne = output<void>();

  protected readonly filter = signal<HandInFilter>({
    assignmentId: null,
    state: 'pending',
    page: 1,
  });
  protected readonly page = signal<HandInPage | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal<string | null>(null);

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
    this.filter.update((f) => ({ ...f, assignmentId: this.assignmentId() }));
    void this.load();
  }

  protected change(patch: Partial<HandInFilter>): void {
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
  protected onMarked(item: HandInItem): void {
    const waiting = this.filter().state === 'pending';
    this.page.update((p) => {
      if (!p) return p;
      if (!waiting) return { ...p, items: p.items.map((i) => (i.id === item.id ? item : i)) };
      return {
        ...p,
        items: p.items.filter((i) => i.id !== item.id),
        total: p.total - 1,
        assignments: p.assignments
          .map((a) => (a.id === item.assignmentId ? { ...a, pending: a.pending - 1 } : a))
          .filter((a) => a.pending > 0),
      };
    });
    if (waiting) this.markedOne.emit();
    // The page emptied but more wait behind it.
    const p = this.page();
    if (waiting && p && !p.items.length && p.total > 0) void this.load();
  }
}
