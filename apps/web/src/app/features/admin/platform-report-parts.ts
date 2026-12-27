import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type {
  ActivityMetric,
  PlatformActivity,
  PlatformGrowth,
  PlatformTeacher,
  WorkspaceStatus,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LxBytesPipe, LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { BarChart } from '../../shared/ui/bar-chart';
import { Button } from '../../shared/ui/button';
import { Segmented } from '../../shared/ui/segmented';
import { ReportFigure } from '../reports/report-parts';

const STATUSES: WorkspaceStatus[] = ['PENDING_APPROVAL', 'ACTIVE', 'SUSPENDED', 'REJECTED'];

/** Students and teachers over the period (M4.5c-1). */
@Component({
  selector: 'app-platform-growth',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, BarChart, ReportFigure],
  host: { class: 'flex flex-col gap-4' },
  template: `
    @let g = report();
    <div class="grid gap-4 sm:grid-cols-3">
      <app-report-figure
        [label]="'admin.reports.growth.students' | transloco"
        [value]="(g.students | lxNumber) ?? ''"
      />
      <app-report-figure
        [label]="'admin.reports.growth.added' | transloco"
        [value]="(g.added | lxNumber) ?? ''"
      />
      <app-report-figure
        [label]="'admin.reports.growth.active' | transloco"
        [value]="(g.active | lxNumber) ?? ''"
        [hint]="'admin.reports.growth.activeHint' | transloco"
      />
    </div>
    <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
      <h2 class="m-0 text-heading font-semibold">
        {{ 'admin.reports.growth.chart.' + g.bucket | transloco }}
      </h2>
      <app-bar-chart
        [points]="g.addedSeries"
        [bucket]="g.bucket"
        [label]="'admin.reports.growth.chart.' + g.bucket | transloco"
        [format]="count"
      />
    </section>
    <div class="grid gap-4 md:grid-cols-2">
      <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
        <h2 class="m-0 text-heading font-semibold">
          {{ 'admin.reports.growth.teachers' | transloco }}
        </h2>
        <dl class="m-0 grid grid-cols-3 gap-3">
          @for (k of teacherKeys; track k) {
            <div class="flex flex-col gap-1 rounded-row bg-row px-3.5 py-3">
              <dt class="text-tag text-muted">{{ 'admin.reports.growth.' + k | transloco }}</dt>
              <dd class="num m-0 text-heading font-semibold">{{ g.teachers[k] | lxNumber }}</dd>
            </div>
          }
        </dl>
      </section>
      <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
        <h2 class="m-0 text-heading font-semibold">
          {{ 'admin.reports.growth.workspaces' | transloco }}
        </h2>
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          @for (s of statuses; track s) {
            <li class="flex items-center justify-between gap-3 text-body">
              <span>{{ 'admin.status.' + s | transloco }}</span>
              <span class="num font-semibold">{{ g.workspaces[s] | lxNumber }}</span>
            </li>
          }
        </ul>
      </section>
    </div>
  `,
})
export class PlatformGrowthView {
  private readonly language = inject(LanguageService);
  readonly report = input.required<PlatformGrowth>();
  protected readonly teacherKeys = ['applied', 'approved', 'rejected'] as const;
  protected readonly statuses = STATUSES;
  protected readonly count = (v: number) => this.language.formatNumber(v);
}

/** Activity over the period: one chart at a time, picked by its total (M4.5c-1). */
@Component({
  selector: 'app-platform-activity',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, BarChart, Segmented],
  host: { class: 'flex flex-col gap-4' },
  template: `
    @let r = report();
    <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
      <app-segmented
        [options]="options()"
        [value]="metric()"
        [label]="'admin.reports.activity.pick' | transloco"
        (valueChange)="metric.set($event)"
      />
      @if (current(); as m) {
        <div class="flex flex-col gap-1">
          <span class="text-caption text-muted">{{
            'admin.reports.activity.total.' + m.metric | transloco
          }}</span>
          <span class="num text-title font-semibold">{{ m.total | lxNumber }}</span>
        </div>
        <app-bar-chart
          [points]="m.series"
          [bucket]="r.bucket"
          [label]="'admin.reports.activity.metric.' + m.metric | transloco"
          [format]="count"
        />
      }
    </section>
  `,
})
export class PlatformActivityView {
  private readonly language = inject(LanguageService);
  private readonly transloco = inject(TranslocoService);
  readonly report = input.required<PlatformActivity>();
  protected readonly metric = signal<ActivityMetric>('WATCHERS');
  protected readonly current = computed(() =>
    this.report().metrics.find((m) => m.metric === this.metric()),
  );
  protected readonly options = computed(() => {
    const lang = this.language.lang();
    return this.report().metrics.map((m) => ({
      value: m.metric,
      label: this.transloco.translate(`admin.reports.activity.metric.${m.metric}`, {}, lang),
    }));
  });
  protected readonly count = (v: number) => this.language.formatNumber(v);
}

type SortKey = 'students' | 'added' | 'active' | 'storageBytes' | 'lastActiveAt';

/** Every teacher's numbers, sortable by the number columns (M4.5c-1). */
@Component({
  selector: 'app-platform-teachers',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxNumberPipe, LxBytesPipe, LxDatePipe, Button],
  host: { class: 'flex flex-col gap-3 rounded-card bg-card p-5 shadow-card' },
  template: `
    @if (teachers().length) {
      <label class="flex max-w-sm flex-col gap-1 text-tag text-muted">
        {{ 'admin.reports.teachers.search' | transloco }}
        <input
          type="search"
          class="lx-input h-10"
          [value]="query()"
          (input)="query.set($any($event.target).value); shown.set(pageSize)"
        />
      </label>
    }
    @if (!sorted().length) {
      <p class="m-0 text-caption text-muted">
        {{
          (teachers().length ? 'admin.reports.teachers.noMatch' : 'admin.reports.teachers.none')
            | transloco
        }}
      </p>
    } @else {
      <div class="-mx-2 overflow-x-auto">
        <table class="w-full min-w-[56rem] border-collapse text-caption">
          <thead>
            <tr class="text-tag text-muted">
              <th class="px-2 py-2 text-start font-medium">
                {{ 'admin.reports.teachers.teacher' | transloco }}
              </th>
              @for (c of numberColumns; track c) {
                <th
                  class="px-2 py-2 font-medium"
                  [class]="c === 'storageBytes' || c === 'lastActiveAt' ? 'text-start' : 'text-end'"
                  [attr.aria-sort]="sort() === c ? (desc() ? 'descending' : 'ascending') : 'none'"
                >
                  <button
                    type="button"
                    class="inline-flex items-center gap-1 rounded-md px-1 text-tag font-medium text-muted hover:text-fg"
                    [class.text-fg]="sort() === c"
                    (click)="sortBy(c)"
                  >
                    {{ 'admin.reports.teachers.' + c | transloco }}
                    @if (sort() === c) {
                      <span aria-hidden="true">{{ desc() ? '↓' : '↑' }}</span>
                    }
                  </button>
                </th>
              }
              <th class="px-2 py-2 text-start font-medium">
                {{ 'admin.reports.teachers.plan' | transloco }}
              </th>
            </tr>
          </thead>
          <tbody>
            @for (t of sorted().slice(0, shown()); track t.id) {
              <tr class="border-t border-line">
                <td class="px-2 py-2.5">
                  <a
                    [routerLink]="['/admin/workspaces', t.id]"
                    class="flex flex-col text-fg no-underline hover:underline"
                  >
                    <span class="font-medium"
                      ><bdi>{{ t.name }}</bdi></span
                    >
                    <span class="text-tag text-muted"
                      ><bdi>{{ t.owner }}</bdi> · {{ 'admin.status.' + t.status | transloco }}</span
                    >
                  </a>
                </td>
                <td class="num px-2 py-2.5 text-end">{{ t.students | lxNumber }}</td>
                <td class="num px-2 py-2.5 text-end">{{ t.added | lxNumber }}</td>
                <td class="num px-2 py-2.5 text-end">{{ t.active | lxNumber }}</td>
                <td class="px-2 py-2.5">
                  <div class="flex min-w-32 flex-col gap-1">
                    <span class="num text-tag"
                      >{{ t.storageBytes | lxBytes }}
                      @if (t.storageLimitBytes) {
                        <span class="text-muted">/ {{ t.storageLimitBytes | lxBytes }}</span>
                      }
                    </span>
                    @if (t.storageLimitBytes) {
                      <span class="h-1.5 w-full overflow-hidden rounded-full bg-track">
                        <span
                          class="block h-full rounded-full"
                          [class]="
                            t.storageBytes / t.storageLimitBytes >= 0.9 ? 'bg-accent' : 'bg-ink'
                          "
                          [style.width.%]="
                            Math.min(100, (t.storageBytes / t.storageLimitBytes) * 100)
                          "
                        ></span>
                      </span>
                    }
                  </div>
                </td>
                <td class="num px-2 py-2.5 text-muted">
                  {{ t.lastActiveAt ? (t.lastActiveAt | lxDate) : '-' }}
                </td>
                <td class="px-2 py-2.5">
                  @if (t.plan; as p) {
                    <span class="flex flex-col">
                      <span>{{ lang() === 'en' ? p.name.en : p.name.ar }}</span>
                      <span class="num text-tag text-muted"
                        >{{ 'home.subscription.' + p.state | transloco }} ·
                        {{ p.endsAt | lxDate }}</span
                      >
                    </span>
                  } @else {
                    <span class="text-muted">{{ 'home.subscription.NONE' | transloco }}</span>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-3">
        <span class="num text-tag text-muted">{{
          'admin.reports.teachers.showing'
            | transloco
              : {
                  shown: (min(shown(), sorted().length) | lxNumber),
                  total: (sorted().length | lxNumber),
                }
        }}</span>
        @if (shown() < sorted().length) {
          <button
            appButton
            type="button"
            variant="outline"
            (click)="shown.update((n) => n + pageSize)"
          >
            {{ 'admin.reports.teachers.more' | transloco }}
          </button>
        }
      </div>
    }
  `,
})
export class PlatformTeachersView {
  /** Rows shown at first, and added by "show more". */
  protected readonly pageSize = 50;
  protected readonly shown = signal(this.pageSize);
  /** Filters by teacher, owner or address. */
  protected readonly query = signal('');
  protected readonly min = Math.min;
  readonly teachers = input.required<PlatformTeacher[]>();
  protected readonly lang = inject(LanguageService).lang;
  protected readonly Math = Math;
  protected readonly numberColumns: SortKey[] = [
    'students',
    'added',
    'active',
    'storageBytes',
    'lastActiveAt',
  ];
  protected readonly sort = signal<SortKey>('students');
  protected readonly desc = signal(true);
  protected readonly sorted = computed(() => {
    const key = this.sort();
    const sign = this.desc() ? -1 : 1;
    const value = (t: PlatformTeacher) =>
      key === 'lastActiveAt' ? (t.lastActiveAt ? Date.parse(t.lastActiveAt) : 0) : t[key];
    const q = this.query().trim().toLowerCase();
    const found = q
      ? this.teachers().filter((t) =>
          [t.name, t.owner, t.slug].some((v) => v.toLowerCase().includes(q)),
        )
      : this.teachers();
    return [...found].sort(
      (a, b) => sign * (value(a) - value(b)) || a.name.localeCompare(b.name, 'ar'),
    );
  });

  protected sortBy(key: SortKey): void {
    if (this.sort() === key) this.desc.update((d) => !d);
    else {
      this.sort.set(key);
      this.desc.set(true);
    }
  }
}
