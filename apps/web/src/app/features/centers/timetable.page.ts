import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  type BranchSummary,
  type GroupOptions,
  type Room,
  type Timetable,
  type TimetableEntry,
  WEEK_ORDER,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { CAIRO } from '../../core/i18n/cairo-time';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { BranchesApi } from './branches.api';
import { GroupsApi } from './groups.api';

const DAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};
const cairoDay = new Intl.DateTimeFormat('en-US', { timeZone: CAIRO, weekday: 'short' });

/** YYYY-MM-DD plus some days. */
function addDays(day: string, days: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * A center's week (M5.3, D98), Saturday to Friday on Cairo's clock: each day's sessions in a
 * branch, filtered by room or teacher. A member who does not see every group, and a teacher
 * asking for their own, sees their teaching only ("my timetable").
 */
@Component({
  selector: 'app-timetable-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxCountPipe, Button, Icon, ErrorState, SkeletonRows],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-1">
          <h1 class="m-0 text-title font-semibold">
            {{ (mineOnly() ? 'timetable.mineTitle' : 'timetable.title') | transloco }}
          </h1>
          <p class="m-0 num text-caption text-muted" data-week-label>
            {{ weekLabel() }}
            @if (table(); as t) {
              · {{ held(t) | lxCount: 'timetable.sessions' }}
            }
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button
            appButton
            type="button"
            variant="ghost"
            size="sm"
            [attr.aria-label]="'timetable.previous' | transloco"
            (click)="move(-7)"
            data-week-prev
          >
            <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />
          </button>
          <button appButton type="button" variant="outline" size="sm" (click)="week.set(undefined)">
            {{ 'timetable.thisWeek' | transloco }}
          </button>
          <button
            appButton
            type="button"
            variant="ghost"
            size="sm"
            [attr.aria-label]="'timetable.next' | transloco"
            (click)="move(7)"
            data-week-next
          >
            <app-icon name="arrow-back" [size]="16" class="ltr:-scale-x-100" />
          </button>
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2" data-filters>
        <select
          class="lx-input w-auto min-w-36"
          [attr.aria-label]="'groups.filter.branch' | transloco"
          [value]="branchId()"
          (change)="pickBranch($any($event.target).value)"
          data-filter="branch"
        >
          <option value="">{{ 'groups.filter.allBranches' | transloco }}</option>
          @for (b of branches(); track b.id) {
            <option [value]="b.id">{{ b.name }}</option>
          }
        </select>
        @if (branchId() && rooms().length) {
          <select
            class="lx-input w-auto min-w-32"
            [attr.aria-label]="'groups.form.room' | transloco"
            [value]="roomId()"
            (change)="roomId.set($any($event.target).value)"
            data-filter="room"
          >
            <option value="">{{ 'timetable.allRooms' | transloco }}</option>
            @for (r of rooms(); track r.id) {
              <option [value]="r.id">{{ r.name }}</option>
            }
          </select>
        }
        @if (seesAll()) {
          <select
            class="lx-input w-auto min-w-36"
            [attr.aria-label]="'groups.filter.teacher' | transloco"
            [value]="teacherUserId()"
            [disabled]="mine()"
            (change)="teacherUserId.set($any($event.target).value)"
            data-filter="teacher"
          >
            <option value="">{{ 'groups.filter.allTeachers' | transloco }}</option>
            @for (t of options()?.teachers ?? []; track t.userId) {
              <option [value]="t.userId">{{ t.fullName }}</option>
            }
          </select>
          @if (isTeacher()) {
            <label class="flex items-center gap-2 text-caption">
              <input
                type="checkbox"
                [checked]="mine()"
                (change)="mine.set($any($event.target).checked)"
              />
              {{ 'timetable.onlyMine' | transloco }}
            </label>
          }
        }
        <a routerLink="../groups" class="ms-auto text-caption font-medium text-fg">{{
          'timetable.toGroups' | transloco
        }}</a>
      </div>

      @if (failed()) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="failed()!" (retry)="load()" />
        </section>
      } @else if (table() === null) {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      } @else {
        <div class="grid gap-3 md:grid-cols-7" data-week>
          @for (d of days(); track d.day) {
            <section
              class="flex min-w-0 flex-col gap-2 rounded-card bg-card p-3 shadow-card"
              [class.ring-2]="d.date === today()"
              [class.ring-accent]="d.date === today()"
              [attr.data-day]="d.day"
            >
              <header class="flex items-baseline justify-between gap-2 px-1">
                <h2 class="m-0 text-body font-semibold">{{ d.name }}</h2>
                <span class="num text-tag text-muted">{{ d.label }}</span>
              </header>
              @for (e of d.entries; track e.sessionId) {
                <a
                  [routerLink]="['../groups', e.groupId]"
                  class="flex flex-col gap-1 rounded-row bg-row px-3 py-2.5 text-fg no-underline transition-colors hover:bg-track"
                  [attr.data-entry]="e.groupName"
                  [attr.data-cancelled]="e.cancelled || null"
                  [class.opacity-60]="e.cancelled"
                >
                  <span class="num flex flex-wrap items-center gap-1.5 text-tag font-semibold"
                    ><span [class.line-through]="e.cancelled"
                      ><bdi>{{ time(e.startsAt) }}</bdi> – <bdi>{{ time(e.endsAt) }}</bdi></span
                    >
                    @if (e.cancelled) {
                      <span class="rounded-full bg-track px-1.5 text-tag font-medium text-muted">{{
                        'sessionChanges.cancelledTag' | transloco
                      }}</span>
                    } @else if (e.kind !== 'REGULAR') {
                      <span
                        class="rounded-full bg-accent-soft px-1.5 text-tag font-medium text-accent-text"
                        >{{ 'sessionChanges.kind.' + e.kind | transloco }}</span
                      >
                    }
                  </span>
                  <bdi class="text-caption font-semibold leading-snug">{{ e.groupName }}</bdi>
                  <span class="truncate text-tag text-muted">
                    @if (!mineOnly()) {
                      <bdi>{{ e.teacher.fullName }}</bdi> ·
                    }
                    @if (e.room) {
                      <bdi>{{ e.room.name }}</bdi>
                    } @else {
                      {{ 'groups.mode.ONLINE' | transloco }}
                    }
                  </span>
                </a>
              } @empty {
                <p class="m-0 px-1 py-2 text-tag text-muted">{{ 'timetable.free' | transloco }}</p>
              }
            </section>
          }
        </div>
      }
    </div>
  `,
})
export class TimetablePage {
  private readonly api = inject(GroupsApi);
  private readonly branchesApi = inject(BranchesApi);
  private readonly workspace = inject(WorkspaceContext);
  private readonly language = inject(LanguageService);
  protected readonly taxonomy = inject(Taxonomy);

  /** Any day of the week shown; none for this week. */
  protected readonly week = signal<string | undefined>(undefined);
  protected readonly branchId = signal('');
  protected readonly roomId = signal('');
  protected readonly teacherUserId = signal('');
  protected readonly mine = signal(false);
  protected readonly table = signal<Timetable | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly branches = signal<BranchSummary[]>([]);
  protected readonly rooms = signal<Room[]>([]);
  protected readonly options = signal<GroupOptions | null>(null);

  protected readonly seesAll = computed(() => {
    this.workspace.access();
    return this.workspace.can('centers.group.view_all');
  });
  protected readonly isTeacher = computed(() => this.workspace.access()?.isTeacher ?? false);
  protected readonly mineOnly = computed(() => !this.seesAll() || this.mine());
  protected readonly today = computed(() =>
    new Intl.DateTimeFormat('en-CA', { timeZone: CAIRO }).format(new Date()),
  );

  protected readonly days = computed(() => {
    const t = this.table();
    if (!t) return [];
    this.language.lang();
    return WEEK_ORDER.map((day, i) => {
      const date = addDays(t.weekStart, i);
      return {
        day,
        date,
        name: this.language.formatDate(`${date}T12:00:00Z`, { weekday: 'long', timeZone: 'UTC' }),
        label: this.language.formatDate(`${date}T12:00:00Z`, {
          day: 'numeric',
          month: 'short',
          timeZone: 'UTC',
        }),
        entries: t.entries.filter(
          (e: TimetableEntry) => DAY_INDEX[cairoDay.format(new Date(e.startsAt))] === day,
        ),
      };
    });
  });
  protected readonly weekLabel = computed(() => {
    const d = this.days();
    return d.length ? `${d[0].label} – ${d[6].label}` : '';
  });

  private request = 0;

  constructor() {
    void this.taxonomy.load().catch(() => undefined);
    void this.branchesApi
      .list(false)
      .then((l) => this.branches.set(l.branches))
      .catch(() => undefined);
    effect(() => {
      if (this.seesAll()) {
        untracked(
          () =>
            void this.api
              .options()
              .then((o) => this.options.set(o))
              .catch(() => undefined),
        );
      }
    });
    effect(() => {
      this.week();
      this.branchId();
      this.roomId();
      this.teacherUserId();
      this.mine();
      untracked(() => void this.load());
    });
  }

  protected async load(): Promise<void> {
    const id = ++this.request;
    this.failed.set(null);
    try {
      const table = await this.api.timetable({
        week: this.week(),
        branchId: this.branchId(),
        roomId: this.roomId(),
        teacherUserId: this.mine() ? undefined : this.teacherUserId(),
        mine: this.mine() || undefined,
      });
      if (id === this.request) this.table.set(table);
    } catch {
      if (id === this.request) this.failed.set('state.errorBody');
    }
  }

  protected move(days: number): void {
    const start = this.table()?.weekStart;
    if (start) this.week.set(addDays(start, days));
  }

  protected async pickBranch(id: string): Promise<void> {
    this.branchId.set(id);
    this.roomId.set('');
    this.rooms.set([]);
    if (!id) return;
    try {
      const branch = await this.branchesApi.branch(id);
      this.rooms.set(branch.roomList.filter((r) => !r.archivedAt));
    } catch {
      this.rooms.set([]);
    }
  }

  protected time(iso: string): string {
    return this.language.formatDate(iso, { timeZone: CAIRO, hour: 'numeric', minute: '2-digit' });
  }

  /** Sessions that take place: cancelled ones stay on the week, faded (M5.7). */
  protected held(t: Timetable): number {
    return t.entries.filter((e) => !e.cancelled).length;
  }
}
