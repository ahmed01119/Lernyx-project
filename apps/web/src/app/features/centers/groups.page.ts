import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  ratePercent,
  type BranchSummary,
  type GroupDetail,
  type GroupList,
  type GroupOptions,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { BranchesApi } from './branches.api';
import { GroupForm } from './group-form';
import { GroupsApi } from './groups.api';
import { PoundsPipe, SlotPipe } from './schedule-format';

type View = 'open' | 'archived';

/**
 * A center's groups (M5.3, D98) as cards, filtered by branch, teacher, subject and grade. A
 * member who does not see every group sees the groups they teach.
 */
@Component({
  selector: 'app-groups-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Button,
    Icon,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
    GroupForm,
    SlotPipe,
    PoundsPipe,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-1">
          <h1 class="m-0 text-title font-semibold">{{ 'groups.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">
            {{ (seesAll() ? 'groups.subtitle' : 'groups.subtitleMine') | transloco }}
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <a appButton variant="outline" size="sm" routerLink="../timetable" data-timetable-link>
            <app-icon name="calendar" [size]="16" />{{ 'groups.timetable' | transloco }}
          </a>
          @if (canManage() && !adding()) {
            <button
              appButton
              type="button"
              variant="accent"
              size="sm"
              data-add-group
              (click)="adding.set(true)"
            >
              <app-icon name="plus" [size]="16" />{{ 'groups.add' | transloco }}
            </button>
          }
        </div>
      </div>

      @if (adding()) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">{{ 'groups.new' | transloco }}</h2>
          <app-group-form (saved)="created($event)" (canceled)="adding.set(false)" />
        </section>
      }

      <div class="flex flex-wrap items-center gap-2" data-filters>
        <app-segmented
          class="w-full sm:w-60"
          [options]="views()"
          [label]="'groups.title' | transloco"
          [(value)]="view"
        />
        <select
          class="lx-input w-auto min-w-36"
          [attr.aria-label]="'groups.filter.branch' | transloco"
          [value]="branchId()"
          (change)="branchId.set($any($event.target).value)"
          data-filter="branch"
        >
          <option value="">{{ 'groups.filter.allBranches' | transloco }}</option>
          @for (b of branches(); track b.id) {
            <option [value]="b.id">{{ b.name }}</option>
          }
        </select>
        @if (seesAll()) {
          <select
            class="lx-input w-auto min-w-36"
            [attr.aria-label]="'groups.filter.teacher' | transloco"
            [value]="teacherUserId()"
            (change)="teacherUserId.set($any($event.target).value)"
            data-filter="teacher"
          >
            <option value="">{{ 'groups.filter.allTeachers' | transloco }}</option>
            @for (t of options()?.teachers ?? []; track t.userId) {
              <option [value]="t.userId">{{ t.fullName }}</option>
            }
          </select>
        }
        <select
          class="lx-input w-auto min-w-36"
          [attr.aria-label]="'groups.filter.subject' | transloco"
          [value]="subjectId()"
          (change)="subjectId.set($any($event.target).value)"
          data-filter="subject"
        >
          <option value="">{{ 'groups.filter.allSubjects' | transloco }}</option>
          @for (s of subjects(); track s.id) {
            <option [value]="s.id">{{ s.name }}</option>
          }
        </select>
        <select
          class="lx-input w-auto min-w-36"
          [attr.aria-label]="'groups.filter.grade' | transloco"
          [value]="gradeLevelId()"
          (change)="gradeLevelId.set($any($event.target).value)"
          data-filter="grade"
        >
          <option value="">{{ 'groups.filter.allGrades' | transloco }}</option>
          @for (g of grades(); track g.id) {
            <option [value]="g.id">{{ g.name }}</option>
          }
        </select>
      </div>

      @if (failed()) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="failed()!" (retry)="load()" />
        </section>
      } @else if (list() === null) {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="3" />
        </section>
      } @else if (list()!.groups.length) {
        <ul class="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3">
          @for (g of list()!.groups; track g.id) {
            <li>
              <a
                [routerLink]="[g.id]"
                class="flex h-full flex-col gap-3 rounded-card bg-card p-5 text-fg no-underline shadow-card transition-transform duration-200 hover:-translate-y-0.5"
                [attr.data-group]="g.name"
              >
                <div class="flex items-start justify-between gap-3">
                  <div class="flex min-w-0 flex-col gap-0.5">
                    <h2 class="m-0 truncate text-heading font-semibold">
                      <bdi>{{ g.name }}</bdi>
                    </h2>
                    <span class="truncate text-caption text-muted">
                      {{ taxonomy.subjectName(g.subjectId) }} ·
                      {{ taxonomy.gradeName(g.gradeLevelId) }}
                    </span>
                  </div>
                  <span
                    class="flex-none rounded-full px-2.5 py-1 text-tag font-medium"
                    [class]="g.mode === 'ONLINE' ? 'bg-ink text-on-ink' : 'bg-row'"
                    >{{ 'groups.mode.' + g.mode | transloco }}</span
                  >
                </div>
                <div class="flex flex-col gap-1.5 text-caption">
                  <span class="flex items-center gap-1.5">
                    <app-icon name="user" [size]="14" class="text-muted" />
                    <bdi>{{ g.teacher.fullName }}</bdi>
                  </span>
                  <span class="flex items-center gap-1.5">
                    <app-icon name="building" [size]="14" class="text-muted" />
                    <bdi>{{ g.branch.name }}</bdi>
                    @if (g.room) {
                      · <bdi>{{ g.room.name }}</bdi>
                    }
                  </span>
                  <span class="flex items-center gap-1.5" data-group-seats>
                    <app-icon name="users" [size]="14" class="text-muted" />
                    <span class="num" [class.text-accent-text]="g.enrolledCount >= g.capacity">{{
                      'enrollment.seats'
                        | transloco: { taken: g.enrolledCount, capacity: g.capacity }
                    }}</span>
                  </span>
                  @let p = pct(g.attendance);
                  @if (p !== null) {
                    <span
                      class="flex items-center gap-1.5"
                      [title]="'rate.of' | transloco: g.attendance!"
                      data-group-rate
                    >
                      <app-icon name="percent" [size]="14" class="text-muted" />
                      <span class="num">{{ 'rate.group' | transloco: { percent: p } }}</span>
                    </span>
                  }
                </div>
                @if (g.slots.length) {
                  <ul class="m-0 flex list-none flex-col gap-1 p-0">
                    @for (s of g.slots; track s.id) {
                      <li class="num rounded-row bg-row px-3 py-1.5 text-caption">
                        {{ s | lxSlot }}
                      </li>
                    }
                  </ul>
                } @else {
                  <p class="m-0 rounded-row bg-row px-3 py-1.5 text-caption text-muted">
                    {{ 'groups.noSlots' | transloco }}
                  </p>
                }
                <div
                  class="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-caption"
                >
                  <span class="num text-muted">
                    @if (g.nextSessionAt) {
                      {{ 'groups.next' | transloco }}: {{ g.nextSessionAt | lxDate: dateTime }}
                    } @else {
                      {{ 'groups.noNext' | transloco }}
                    }
                  </span>
                  <span class="num font-semibold">
                    @if (g.paymentType === 'FREE_WITH_COURSE') {
                      {{ 'groups.payment.FREE_WITH_COURSE' | transloco }}
                    } @else {
                      {{
                        'groups.priceOf.' + g.paymentType
                          | transloco: { amount: (g.pricePiasters | lxPounds) }
                      }}
                    }
                  </span>
                </div>
              </a>
            </li>
          }
        </ul>
      } @else {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state
            icon="users"
            [title]="'groups.empty.' + view() | transloco"
            [body]="view() === 'open' && canManage() ? ('groups.emptyBody' | transloco) : ''"
          />
        </section>
      }
    </div>
  `,
})
export class GroupsPage {
  /** A rate as a whole percent, or null before any session counted (M5.6b). */
  protected readonly pct = ratePercent;

  private readonly api = inject(GroupsApi);
  private readonly branchesApi = inject(BranchesApi);
  private readonly router = inject(Router);
  private readonly workspace = inject(WorkspaceContext);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  protected readonly taxonomy = inject(Taxonomy);

  protected readonly dateTime: Intl.DateTimeFormatOptions = {
    ...CAIRO_DATE_TIME,
    weekday: 'short',
  };

  protected readonly view = signal<View>('open');
  protected readonly branchId = signal('');
  protected readonly teacherUserId = signal('');
  protected readonly subjectId = signal('');
  protected readonly gradeLevelId = signal('');
  protected readonly list = signal<GroupList | null>(null);
  protected readonly failed = signal<string | null>(null);
  protected readonly adding = signal(false);
  protected readonly branches = signal<BranchSummary[]>([]);
  protected readonly options = signal<GroupOptions | null>(null);

  protected readonly canManage = computed(() => {
    this.workspace.access();
    return this.workspace.can('centers.group.manage');
  });
  protected readonly seesAll = computed(() => {
    this.workspace.access();
    return this.workspace.can('centers.group.view_all');
  });
  protected readonly subjects = computed(() => this.taxonomy.subjectsFor(null));
  protected readonly grades = computed(() => this.taxonomy.grades());
  protected readonly views = computed<SegmentOption<View>[]>(() => {
    this.language.lang();
    return [
      { value: 'open', label: this.transloco.translate('groups.view.open') },
      { value: 'archived', label: this.transloco.translate('groups.view.archived') },
    ];
  });

  /** Answers to an older filter are dropped. */
  private request = 0;

  constructor() {
    void this.taxonomy.load().catch(() => undefined);
    void this.branchesApi
      .list(false)
      .then((l) => this.branches.set(l.branches))
      .catch(() => undefined);
    effect(() => {
      if (this.seesAll() || this.canManage()) {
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
      this.view();
      this.branchId();
      this.teacherUserId();
      this.subjectId();
      this.gradeLevelId();
      untracked(() => void this.load());
    });
  }

  protected async load(): Promise<void> {
    const id = ++this.request;
    this.list.set(null);
    this.failed.set(null);
    try {
      const list = await this.api.list({
        archived: this.view() === 'archived',
        branchId: this.branchId(),
        teacherUserId: this.teacherUserId(),
        subjectId: this.subjectId(),
        gradeLevelId: this.gradeLevelId(),
      });
      if (id === this.request) this.list.set(list);
    } catch {
      if (id === this.request) this.failed.set('state.errorBody');
    }
  }

  protected created(group: GroupDetail): void {
    this.adding.set(false);
    void this.router.navigate([this.router.url.split('?')[0], group.id]);
  }
}
