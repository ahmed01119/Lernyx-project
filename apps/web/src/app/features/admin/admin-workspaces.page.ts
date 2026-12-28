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
import type { AdminWorkspaceSummary, WorkspaceStatus } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AdminApi } from './admin.api';
import { WorkspaceStatusTag } from './workspace-status';

type Tab = WorkspaceStatus | 'ALL';
type Kind = 'ALL' | 'TEACHER' | 'CENTER';
const TABS: Tab[] = ['PENDING_APPROVAL', 'ACTIVE', 'SUSPENDED', 'REJECTED', 'ALL'];
const PAGE = 20;

/**
 * Teacher and center applications and workspaces (A2, M5.1): status tabs with their counts, teachers
 * or centers, search by name, link or owner email, newest first. Tab, kind and search live in the
 * address (?status=&type=&q=).
 */
@Component({
  selector: 'app-admin-workspaces',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    LxNumberPipe,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    Segmented,
    WorkspaceStatusTag,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-1">
        <h1 class="m-0 text-title font-semibold">{{ 'admin.workspaces.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'admin.workspaces.subtitle' | transloco }}</p>
      </div>

      <section class="flex flex-col gap-4 rounded-card bg-card p-4 shadow-card sm:p-5">
        <div class="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <nav
            class="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1"
            [attr.aria-label]="'admin.workspaces.filter' | transloco"
          >
            @for (t of tabs; track t) {
              <a
                [routerLink]="[]"
                [queryParams]="{ status: t === 'PENDING_APPROVAL' ? null : t, q: query() || null }"
                [attr.aria-current]="t === tab() ? 'page' : null"
                class="flex h-9 flex-none items-center gap-2 rounded-full px-3.5 text-caption whitespace-nowrap no-underline transition-colors duration-150"
                [class]="
                  t === tab()
                    ? 'bg-ink font-semibold text-on-ink'
                    : 'text-muted hover:bg-row hover:text-fg'
                "
              >
                {{ 'admin.workspaces.tab.' + t | transloco }}
                @if (!query() && kind() === 'ALL' && counts()[t] !== undefined) {
                  <span
                    class="num rounded-full px-1.5 text-tag"
                    [class]="
                      t === tab()
                        ? 'bg-on-ink/15'
                        : t === 'PENDING_APPROVAL' && counts()[t]
                          ? 'bg-accent text-on-accent'
                          : 'bg-row'
                    "
                    >{{ counts()[t] | lxNumber }}</span
                  >
                }
              </a>
            }
          </nav>

          <div class="flex flex-col gap-2 sm:flex-row sm:items-center">
            <app-segmented
              class="sm:w-64"
              [options]="kinds()"
              [label]="'admin.workspaces.kind.label' | transloco"
              [value]="kind()"
              (valueChange)="pickKind($event)"
            />
            <form
              role="search"
              class="flex gap-2"
              (submit)="$event.preventDefault(); search(box.value)"
            >
              <input
                #box
                type="search"
                class="lx-input h-9 min-w-0 flex-1 lg:w-72"
                [value]="query()"
                maxlength="100"
                [placeholder]="'admin.workspaces.search' | transloco"
                [attr.aria-label]="'admin.workspaces.search' | transloco"
              />
              <button appButton type="submit" variant="outline" size="sm">
                {{ 'admin.workspaces.searchButton' | transloco }}
              </button>
            </form>
          </div>
        </div>

        @if (failed()) {
          <app-error-state (retry)="reload()" />
        } @else if (items() === null) {
          <app-skeleton-rows [rows]="5" />
        } @else if (items()!.length) {
          <ul class="m-0 flex list-none flex-col gap-2 p-0">
            @for (w of items(); track w.id) {
              <li>
                <a
                  [routerLink]="['/admin/workspaces', w.id]"
                  class="flex items-center gap-3 rounded-row bg-row px-3.5 py-3 text-fg no-underline transition-colors duration-150 hover:bg-track"
                >
                  <span
                    class="flex size-9 flex-none items-center justify-center rounded-full bg-card font-semibold"
                    aria-hidden="true"
                    >{{ w.name.trim().charAt(0) }}</span
                  >
                  <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span class="flex min-w-0 items-center gap-2">
                      <span class="truncate font-medium"
                        ><bdi>{{ w.name }}</bdi></span
                      >
                      @if (w.type === 'CENTER') {
                        <span
                          class="inline-flex flex-none items-center rounded-full bg-card px-2 py-0.5 text-tag font-medium"
                          >{{ 'admin.workspaces.kind.oneCenter' | transloco }}</span
                        >
                      }
                      @if (tab() === 'ALL') {
                        <app-workspace-status [status]="w.status" />
                      }
                    </span>
                    <span class="truncate text-caption text-muted">
                      <bdi>{{ w.owner.fullName }}</bdi> ·
                      <bdi dir="ltr">{{ w.owner.email ?? w.owner.phone }}</bdi>
                    </span>
                    @if (
                      w.rejectionReason && (w.status === 'REJECTED' || w.status === 'SUSPENDED')
                    ) {
                      <span class="truncate text-caption text-muted"
                        >{{ 'admin.workspaces.reason' | transloco }}:
                        <bdi>{{ w.rejectionReason }}</bdi></span
                      >
                    }
                  </span>
                  <span class="num hidden flex-none text-tag text-muted sm:inline">{{
                    'admin.dashboard.submitted' | transloco: { date: (w.submittedAt | lxDate) }
                  }}</span>
                  <app-icon
                    name="chevron-down"
                    [size]="16"
                    class="flex-none -rotate-90 text-muted rtl:rotate-90"
                  />
                </a>
              </li>
            }
          </ul>
          @if (next()) {
            <button
              appButton
              type="button"
              variant="outline"
              size="sm"
              class="self-center"
              [loading]="loadingMore()"
              (click)="more()"
            >
              {{ 'admin.workspaces.more' | transloco }}
            </button>
          }
        } @else {
          <app-empty-state
            [icon]="query() ? 'inbox' : 'check'"
            [title]="
              (query() ? 'admin.workspaces.noMatch' : 'admin.workspaces.empty.' + tab()) | transloco
            "
          />
        }
      </section>
    </div>
  `,
})
export class AdminWorkspacesPage {
  private readonly api = inject(AdminApi);
  private readonly router = inject(Router);

  /** From the address: `?status=` (absent = awaiting review) and `?q=`. */
  readonly status = input<string>();
  readonly q = input<string>();
  /** `?type=TEACHER|CENTER`; absent = both. */
  readonly type = input<string>();
  private readonly labels = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  protected readonly kinds = computed<SegmentOption<Kind>[]>(() => {
    this.language.lang();
    return (['ALL', 'TEACHER', 'CENTER'] as const).map((value) => ({
      value,
      label: this.labels.translate(`admin.workspaces.kind.${value}`),
    }));
  });

  protected readonly tabs = TABS;
  protected readonly items = signal<AdminWorkspaceSummary[] | null>(null);
  protected readonly next = signal<string | null>(null);
  protected readonly failed = signal(false);
  protected readonly loadingMore = signal(false);
  protected readonly counts = signal<Partial<Record<Tab, number>>>({});

  protected tab(): Tab {
    const s = this.status();
    return TABS.includes(s as Tab) ? (s as Tab) : 'PENDING_APPROVAL';
  }

  protected kind(): Kind {
    const t = this.type();
    return t === 'TEACHER' || t === 'CENTER' ? t : 'ALL';
  }

  protected pickKind(kind: Kind): void {
    void this.router.navigate([], {
      queryParams: { type: kind === 'ALL' ? null : kind },
      queryParamsHandling: 'merge',
    });
  }

  protected query(): string {
    return (this.q() ?? '').trim();
  }

  /** Answers to an older tab or search are dropped. */
  private request = 0;

  constructor() {
    effect(() => {
      const tab = this.tab();
      const q = this.query();
      this.kind();
      untracked(() => void this.load(tab, q));
    });
    void this.loadCounts();
  }

  protected reload(): void {
    void this.load(this.tab(), this.query());
  }

  protected search(value: string): void {
    void this.router.navigate([], {
      queryParams: { q: value.trim() || null },
      queryParamsHandling: 'merge',
    });
  }

  protected async more(): Promise<void> {
    const cursor = this.next();
    if (!cursor) return;
    this.loadingMore.set(true);
    const id = this.request;
    try {
      const page = await this.api.workspaces({ ...this.filter(), cursor, limit: PAGE });
      if (id !== this.request) return;
      this.items.update((list) => [...(list ?? []), ...page.data]);
      this.next.set(page.nextCursor);
    } catch {
      // The button stays; the admin can try again.
    } finally {
      this.loadingMore.set(false);
    }
  }

  private filter(): { status?: WorkspaceStatus; type?: 'TEACHER' | 'CENTER'; q?: string } {
    const tab = this.tab();
    const kind = this.kind();
    return {
      status: tab === 'ALL' ? undefined : tab,
      type: kind === 'ALL' ? undefined : kind,
      q: this.query() || undefined,
    };
  }

  private async load(_tab: Tab, _q: string): Promise<void> {
    const id = ++this.request;
    this.items.set(null);
    this.failed.set(false);
    try {
      const page = await this.api.workspaces({ ...this.filter(), limit: PAGE });
      if (id !== this.request) return;
      this.items.set(page.data);
      this.next.set(page.nextCursor);
    } catch {
      if (id === this.request) this.failed.set(true);
    }
  }

  private async loadCounts(): Promise<void> {
    try {
      const { workspaces } = await this.api.dashboard();
      const all = Object.values(workspaces).reduce((a, b) => a + b, 0);
      this.counts.set({ ...workspaces, ALL: all });
    } catch {
      // Tabs work without their counts.
    }
  }
}
