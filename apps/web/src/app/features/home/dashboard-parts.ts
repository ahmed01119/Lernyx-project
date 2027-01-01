import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type {
  DashboardDeadline,
  DashboardEngagement,
  DashboardMoney,
  DashboardStudents,
  WorkItem,
  WorkKind,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { relativeTime } from '../../core/i18n/relative-time';
import { BarChart } from '../../shared/ui/bar-chart';
import { Icon, type IconName } from '../../shared/ui/icon';
import { LxMoneyPipe } from '../commerce/price-text';

/** Where each kind of work is done, and its icon. */
const WORK_LINKS: Record<
  WorkKind,
  { path: string; query?: Record<string, string>; icon: IconName }
> = {
  HELP_MINE: { path: 'help', query: { tab: 'MINE' }, icon: 'chat' },
  HELP_WAITING: { path: 'help', icon: 'chat' },
  TRANSFERS: { path: 'receipts', icon: 'receipt' },
  ANSWERS: { path: 'grading', icon: 'pencil' },
  HAND_INS: { path: 'grading', query: { kind: 'handIns' }, icon: 'homework' },
  FOLLOWUP_MINE: { path: 'followup', query: { tab: 'MINE' }, icon: 'users' },
  FOLLOWUP_NEW: { path: 'followup', icon: 'alert' },
};

/**
 * "Your work today" (M4.5b-1): each kind of work waiting for the member, how much and since
 * when, linked to where it is done. Counted on every visit.
 */
@Component({
  selector: 'app-work-today',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxNumberPipe, Icon],
  host: { class: 'flex flex-col gap-4 rounded-card bg-card p-5 shadow-card' },
  template: `
    <h2 class="m-0 text-heading font-semibold">{{ 'home.dash.work.title' | transloco }}</h2>
    @if (items().length) {
      <ul class="m-0 grid list-none gap-2 p-0 md:grid-cols-2">
        @for (item of items(); track item.kind) {
          @let link = links[item.kind];
          <li>
            <a
              [routerLink]="link.path"
              [queryParams]="link.query"
              class="flex items-center gap-3 rounded-row bg-row px-3.5 py-3 text-fg no-underline transition-colors duration-150 hover:bg-track"
            >
              <span class="flex size-9 flex-none items-center justify-center rounded-full bg-card">
                <app-icon [name]="link.icon" [size]="16" />
              </span>
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="font-medium">{{ 'home.dash.work.' + item.kind | transloco }}</span>
                @if (item.since) {
                  <span class="text-caption text-muted">{{
                    'home.dash.work.since' | transloco: { ago: ago(item.since) }
                  }}</span>
                }
              </span>
              <span class="num text-heading font-semibold">{{ item.count | lxNumber }}</span>
            </a>
          </li>
        }
      </ul>
    } @else {
      <p class="m-0 flex items-center gap-2.5 text-caption text-muted">
        <span class="flex size-8 flex-none items-center justify-center rounded-full bg-row text-fg">
          <app-icon name="check" [size]="15" />
        </span>
        {{ 'home.dash.work.allDone' | transloco }}
      </p>
    }
  `,
})
export class WorkToday {
  private readonly language = inject(LanguageService);
  readonly items = input.required<WorkItem[]>();
  protected readonly links = WORK_LINKS;

  protected ago(at: string): string {
    return relativeTime(at, this.language.intlLocale());
  }
}

/** Students now, the new ones of the last 7 days and a bar per day. */
@Component({
  selector: 'app-dash-students',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxNumberPipe, BarChart],
  host: { class: 'flex flex-col gap-3 rounded-card bg-card p-5 shadow-card' },
  template: `
    @let s = data();
    <div class="flex items-start justify-between gap-3">
      <div class="flex flex-col gap-1">
        <span class="text-caption text-muted">{{ 'home.dash.students.title' | transloco }}</span>
        <span class="num text-title font-semibold">{{ s.holders | lxNumber }}</span>
        <span class="text-tag text-muted">{{
          'home.dash.students.added' | transloco: { n: (s.added | lxNumber) }
        }}</span>
      </div>
      <a routerLink="reports" class="text-caption font-medium text-fg">{{
        'home.dash.reports' | transloco
      }}</a>
    </div>
    <app-bar-chart
      [points]="s.series"
      [compact]="true"
      [label]="'home.dash.students.chart' | transloco"
      [format]="count"
    />
  `,
})
export class DashStudents {
  private readonly language = inject(LanguageService);
  readonly data = input.required<DashboardStudents>();
  protected readonly count = (v: number) => this.language.formatNumber(v);
}

/** How many holders watched a lesson in the last 7 days, as a ring. */
@Component({
  selector: 'app-dash-engagement',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe],
  host: { class: 'flex flex-col gap-3 rounded-card bg-card p-5 shadow-card' },
  template: `
    @let e = data();
    <span class="text-caption text-muted">{{ 'home.dash.engagement.title' | transloco }}</span>
    <div class="flex flex-1 items-center gap-5">
      <svg viewBox="0 0 120 120" class="size-28 flex-none -rotate-90" aria-hidden="true">
        <circle cx="60" cy="60" r="50" fill="none" class="stroke-row" stroke-width="12" />
        @if (e.watched) {
          <circle
            cx="60"
            cy="60"
            r="50"
            fill="none"
            class="stroke-ink"
            stroke-width="12"
            stroke-linecap="round"
            [attr.stroke-dasharray]="dash()"
          />
        }
      </svg>
      <div class="flex flex-col gap-1">
        <span class="num text-title font-semibold">{{ percent() | lxNumber }}%</span>
        <span class="text-caption text-muted">{{
          'home.dash.engagement.body'
            | transloco: { watched: (e.watched | lxNumber), holders: (e.holders | lxNumber) }
        }}</span>
      </div>
    </div>
  `,
})
export class DashEngagement {
  readonly data = input.required<DashboardEngagement>();
  protected readonly percent = computed(() => {
    const e = this.data();
    return e.holders ? Math.round((e.watched / e.holders) * 100) : 0;
  });
  /** The ring's drawn length out of its whole (2πr). */
  protected readonly dash = computed(() => {
    const whole = 2 * Math.PI * 50;
    const e = this.data();
    return `${e.holders ? (e.watched / e.holders) * whole : 0} ${whole}`;
  });
}

/** Approved transfers this month, next to the same days of last month. */
@Component({
  selector: 'app-dash-money',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, LxMoneyPipe],
  host: { class: 'flex flex-col gap-1 rounded-card bg-card p-5 shadow-card' },
  template: `
    @let m = data();
    <span class="text-caption text-muted">{{ 'home.dash.money.title' | transloco }}</span>
    <span class="num text-title font-semibold">{{ m.month.piasters | lxMoney }}</span>
    <span class="text-tag text-muted">{{
      'home.dash.money.count' | transloco: { n: (m.month.count | lxNumber) }
    }}</span>
    <div class="mt-auto flex flex-col gap-1 border-t border-line pt-3">
      <span class="text-caption">{{
        'home.dash.money.before' | transloco: { amount: (m.before.piasters | lxMoney) }
      }}</span>
      @if (change(); as c) {
        <span class="num text-tag text-muted">{{
          'home.dash.money.' + c.way | transloco: { p: (c.percent | lxNumber) }
        }}</span>
      }
    </div>
  `,
})
export class DashMoney {
  readonly data = input.required<DashboardMoney>();
  /** The change against last month in whole percent; none when last month had nothing. */
  protected readonly change = computed(() => {
    const { month, before } = this.data();
    if (!before.piasters) return null;
    const percent = Math.round(((month.piasters - before.piasters) / before.piasters) * 100);
    return {
      way: percent > 0 ? 'up' : percent < 0 ? 'down' : 'same',
      percent: Math.abs(percent),
    };
  });
}

/** Exams closing and assignments due in the next 7 days, with how many holders sent them. */
@Component({
  selector: 'app-dash-deadlines',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, RouterLink, TranslocoPipe, LxNumberPipe, Icon],
  host: { class: 'flex flex-col gap-4 rounded-card bg-card p-5 shadow-card' },
  template: `
    <div class="flex flex-col gap-0.5">
      <h2 class="m-0 text-heading font-semibold">{{ 'home.dash.deadlines.title' | transloco }}</h2>
      <span class="text-caption text-muted">{{ 'home.dash.deadlines.subtitle' | transloco }}</span>
    </div>
    @if (items().length) {
      <ul class="m-0 flex list-none flex-col gap-2 p-0">
        @for (d of items(); track d.id) {
          <li>
            <ng-template #row>
              <span class="flex size-9 flex-none items-center justify-center rounded-full bg-card">
                <app-icon [name]="d.kind === 'EXAM' ? 'exam' : 'homework'" [size]="16" />
              </span>
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate font-medium"
                  ><bdi>{{ d.title }}</bdi></span
                >
                <span class="truncate text-caption text-muted"
                  ><bdi>{{ d.course.title }}</bdi></span
                >
                <span class="text-caption font-medium" [title]="exact(d.at)">{{
                  'home.dash.deadlines.' + d.kind | transloco: { when: soon(d.at) }
                }}</span>
              </span>
              <span class="flex w-24 flex-none flex-col items-end gap-1.5">
                <span class="num text-tag text-muted">{{
                  'home.dash.deadlines.sent'
                    | transloco: { sent: (d.sent | lxNumber), holders: (d.holders | lxNumber) }
                }}</span>
                <span class="h-1.5 w-full overflow-hidden rounded-full bg-track">
                  <span
                    class="block h-full rounded-full bg-ink"
                    [style.width.%]="d.holders ? (d.sent / d.holders) * 100 : 0"
                  ></span>
                </span>
              </span>
            </ng-template>
            @if (linked()) {
              <a
                [routerLink]="[
                  'courses',
                  d.course.id,
                  d.kind === 'EXAM' ? 'exams' : 'assignments',
                  d.id,
                ]"
                class="flex items-center gap-3 rounded-row bg-row px-3.5 py-3 text-fg no-underline transition-colors duration-150 hover:bg-track"
              >
                <ng-container [ngTemplateOutlet]="row" />
              </a>
            } @else {
              <div class="flex items-center gap-3 rounded-row bg-row px-3.5 py-3">
                <ng-container [ngTemplateOutlet]="row" />
              </div>
            }
          </li>
        }
      </ul>
    } @else {
      <p class="m-0 text-caption text-muted">{{ 'home.dash.deadlines.none' | transloco }}</p>
    }
  `,
})
export class DashDeadlines {
  private readonly language = inject(LanguageService);
  readonly items = input.required<DashboardDeadline[]>();
  /** Rows open the exam or assignment for members who may see the course. */
  readonly linked = input(false);

  protected soon(at: string): string {
    return relativeTime(at, this.language.intlLocale());
  }

  protected exact(at: string): string {
    return this.language.formatDate(at, { dateStyle: 'medium', timeStyle: 'short' });
  }
}
