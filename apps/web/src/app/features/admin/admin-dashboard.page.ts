import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import type { AdminDashboard, AdminWorkspaceSummary, WorkspaceStatus } from '@edu/shared';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Icon, type IconName } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AdminApi } from './admin.api';

interface Tile {
  key: string;
  icon: IconName;
  value: number;
  /** A second line, already translated by key + params. */
  hint?: { key: string; params: Record<string, unknown> };
}

/** Order of the workspace states in the status card: the ones needing action first. */
const STATUSES: WorkspaceStatus[] = ['PENDING_APPROVAL', 'ACTIVE', 'SUSPENDED', 'REJECTED'];

/**
 * Super Admin home (A1): platform numbers and the teacher applications waiting for review, all
 * from `/admin/dashboard` and `/admin/workspaces` (D71).
 */
@Component({
  selector: 'app-admin-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxNumberPipe,
    LxDatePipe,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-1">
        <h1 class="m-0 text-title font-semibold">{{ 'admin.dashboard.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'admin.dashboard.subtitle' | transloco }}</p>
      </div>

      @if (failed()) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state (retry)="load()" />
        </section>
      } @else {
        <section
          class="grid grid-cols-2 gap-3 lg:grid-cols-4"
          [attr.aria-label]="'admin.dashboard.numbers' | transloco"
          [attr.aria-busy]="!stats()"
        >
          @for (tile of tiles(); track tile.key) {
            <div class="flex flex-col gap-3 rounded-card bg-card p-4 shadow-card sm:p-5">
              <span class="flex items-center gap-2 text-caption text-muted">
                <span class="flex size-8 items-center justify-center rounded-full bg-row text-fg">
                  <app-icon [name]="tile.icon" [size]="15" />
                </span>
                {{ tile.key | transloco }}
              </span>
              <span class="num text-title font-semibold">{{ tile.value | lxNumber }}</span>
              @if (tile.hint; as hint) {
                <span class="num text-tag text-muted">{{ hint.key | transloco: hint.params }}</span>
              }
            </div>
          } @empty {
            @for (i of [1, 2, 3, 4]; track i) {
              <div class="h-[132px] animate-pulse rounded-card bg-card shadow-card"></div>
            }
          }
        </section>

        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
            <div class="flex items-center justify-between gap-3">
              <h2 class="m-0 text-heading font-semibold">
                {{ 'admin.dashboard.pendingTitle' | transloco }}
              </h2>
              @if (stats(); as s) {
                <span
                  class="num rounded-full px-2.5 py-0.5 text-tag font-semibold"
                  [class]="
                    s.workspaces.PENDING_APPROVAL ? 'bg-accent text-on-accent' : 'bg-row text-muted'
                  "
                  >{{ s.workspaces.PENDING_APPROVAL | lxNumber }}</span
                >
              }
            </div>
            @if (pending() === null) {
              <app-skeleton-rows [rows]="3" />
            } @else if (pending()!.length) {
              <ul class="m-0 flex list-none flex-col gap-2 p-0">
                @for (w of pending(); track w.id) {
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
                      <span class="flex min-w-0 flex-1 flex-col">
                        <span class="truncate font-medium"
                          ><bdi>{{ w.name }}</bdi></span
                        >
                        <span class="truncate text-caption text-muted">
                          <bdi>{{ w.owner.fullName }}</bdi> ·
                          <bdi dir="ltr">{{ w.owner.email ?? w.owner.phone }}</bdi>
                        </span>
                      </span>
                      <span class="num hidden flex-none text-tag text-muted sm:inline">{{
                        'admin.dashboard.submitted' | transloco: { date: (w.submittedAt | lxDate) }
                      }}</span>
                    </a>
                  </li>
                }
              </ul>
              @if (stats(); as s) {
                @if (s.workspaces.PENDING_APPROVAL > pending()!.length) {
                  <a routerLink="/admin/workspaces" class="num text-caption font-medium text-fg">
                    {{
                      'admin.dashboard.morePending'
                        | transloco: { n: s.workspaces.PENDING_APPROVAL - pending()!.length }
                    }}
                  </a>
                }
              }
            } @else {
              <app-empty-state
                icon="check"
                [title]="'admin.dashboard.noPendingTitle' | transloco"
                [body]="'admin.dashboard.noPendingBody' | transloco"
              />
            }
          </section>

          <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">
              {{ 'admin.dashboard.workspacesTitle' | transloco }}
            </h2>
            @if (stats(); as s) {
              <ul class="m-0 flex list-none flex-col gap-1 p-0">
                @for (status of statuses; track status) {
                  <li class="flex items-center gap-3 rounded-row px-1 py-2">
                    <span
                      class="size-2.5 flex-none rounded-full"
                      [class]="dot[status]"
                      aria-hidden="true"
                    ></span>
                    <span class="flex-1 text-body">{{ 'admin.status.' + status | transloco }}</span>
                    <span class="num text-heading font-semibold">{{
                      s.workspaces[status] | lxNumber
                    }}</span>
                  </li>
                }
              </ul>
            } @else {
              <app-skeleton-rows [rows]="4" />
            }
          </section>
        </div>
      }
    </div>
  `,
})
export class AdminDashboardPage implements OnInit {
  private readonly api = inject(AdminApi);

  protected readonly stats = signal<AdminDashboard | null>(null);
  /** The five newest applications (the API lists newest first); null while loading. */
  protected readonly pending = signal<AdminWorkspaceSummary[] | null>(null);
  protected readonly failed = signal(false);
  protected readonly statuses = STATUSES;
  protected readonly dot: Record<WorkspaceStatus, string> = {
    PENDING_APPROVAL: 'bg-accent',
    ACTIVE: 'bg-ink',
    SUSPENDED: 'bg-muted',
    REJECTED: 'border-2 border-muted',
  };

  protected readonly tiles = computed<Tile[]>(() => {
    const s = this.stats();
    if (!s) return [];
    return [
      {
        key: 'admin.dashboard.users',
        icon: 'user',
        value: s.users.total,
        hint: { key: 'admin.dashboard.newThisWeek', params: { n: s.users.newLast7Days } },
      },
      { key: 'admin.dashboard.students', icon: 'book', value: s.users.students },
      { key: 'admin.dashboard.activeTeachers', icon: 'shield', value: s.workspaces.ACTIVE },
      { key: 'admin.dashboard.assistants', icon: 'layers', value: s.staffMembers },
    ];
  });

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      const [stats, pending] = await Promise.all([
        this.api.dashboard(),
        this.api.workspaces({ status: 'PENDING_APPROVAL', limit: 5 }),
      ]);
      this.stats.set(stats);
      this.pending.set(pending.data);
    } catch {
      this.failed.set(true);
    }
  }
}
