import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import {
  cairoToday,
  type PlatformActivity,
  type PlatformGrowth,
  type PlatformRenewals,
  type PlatformRevenue,
  type PlatformTeachers,
  REPORT_LIMITS,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented } from '../../shared/ui/segmented';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { AdminReportsApi, type PeriodFilter } from './admin-reports.api';
import {
  PlatformActivityView,
  PlatformGrowthView,
  PlatformTeachersView,
} from './platform-report-parts';
import { PlatformRenewalsView, PlatformRevenueView } from './platform-money-parts';

type Tab = 'growth' | 'activity' | 'teachers' | 'revenue' | 'renewals';
type Span = '7' | '30' | 'month' | 'custom';

function daysBefore(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * The Super Admin's platform reports (M4.5c, D95): growth, activity, teachers and revenue over a
 * period, with the teachers and payments sheets, and renewals due. Reports over a period are
 * kept 5 minutes, as the page says; renewals are counted on every visit.
 */
@Component({
  selector: 'app-admin-reports-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    TranslocoPipe,
    Alert,
    Button,
    Icon,
    Segmented,
    ErrorState,
    SkeletonRows,
    PlatformGrowthView,
    PlatformActivityView,
    PlatformTeachersView,
    PlatformRevenueView,
    PlatformRenewalsView,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'admin.reports.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'admin.reports.subtitle' | transloco }}</p>
        </div>
        @if (sheetKind(); as kind) {
          <button
            appButton
            type="button"
            variant="outline"
            [loading]="downloading()"
            (click)="download()"
          >
            <app-icon name="download" [size]="17" class="me-1.5" />{{
              'admin.reports.sheet.' + kind | transloco
            }}
          </button>
        }
      </div>

      <div class="flex flex-col gap-3 rounded-card bg-card p-4 shadow-card">
        <app-segmented
          class="max-w-2xl"
          [options]="tabs()"
          [value]="tab()"
          [label]="'reports.tabsLabel' | transloco"
          (valueChange)="tab.set($event)"
        />
        @if (tab() !== 'renewals') {
          <div class="flex flex-wrap items-end gap-3">
            <app-segmented
              class="w-full max-w-lg"
              [options]="spans()"
              [value]="span()"
              [label]="'reports.period' | transloco"
              (valueChange)="setSpan($event)"
            />
            @if (span() === 'custom') {
              <label class="flex flex-col gap-1 text-tag text-muted">
                {{ 'reports.from' | transloco }}
                <input
                  type="date"
                  class="lx-input num h-10"
                  dir="ltr"
                  [max]="to()"
                  [value]="from()"
                  (change)="from.set($any($event.target).value)"
                />
              </label>
              <label class="flex flex-col gap-1 text-tag text-muted">
                {{ 'reports.to' | transloco }}
                <input
                  type="date"
                  class="lx-input num h-10"
                  dir="ltr"
                  [min]="from()"
                  [max]="today"
                  [value]="to()"
                  (change)="to.set($any($event.target).value)"
                />
              </label>
            }
          </div>
          @if (tooLong()) {
            <p class="m-0 text-caption text-accent-text" role="alert">
              {{ 'reports.tooLong' | transloco }}
            </p>
          }
        }
      </div>

      @if (sheetError(); as e) {
        <app-alert>{{ e | transloco }}</app-alert>
      }

      @if (error(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else {
        @switch (tab()) {
          @case ('growth') {
            @if (growth(); as r) {
              <app-platform-growth [report]="r" />
            } @else {
              <ng-container [ngTemplateOutlet]="loading" />
            }
          }
          @case ('activity') {
            @if (activity(); as r) {
              <app-platform-activity [report]="r" />
            } @else {
              <ng-container [ngTemplateOutlet]="loading" />
            }
          }
          @case ('teachers') {
            @if (teachers(); as r) {
              <app-platform-teachers [teachers]="r.teachers" />
            } @else {
              <ng-container [ngTemplateOutlet]="loading" />
            }
          }
          @case ('revenue') {
            @if (revenue(); as r) {
              <app-platform-revenue [report]="r" />
            } @else {
              <ng-container [ngTemplateOutlet]="loading" />
            }
          }
          @case ('renewals') {
            @if (renewals(); as r) {
              <app-platform-renewals [renewals]="r.renewals" />
            } @else {
              <ng-container [ngTemplateOutlet]="loading" />
            }
          }
        }
        <p class="m-0 text-tag text-muted">
          {{ (tab() === 'renewals' ? 'admin.reports.live' : 'admin.reports.cached') | transloco }}
        </p>
      }
    </div>

    <ng-template #loading>
      <section class="rounded-card bg-card p-5 shadow-card">
        <app-skeleton-rows [rows]="5" />
      </section>
    </ng-template>
  `,
})
export class AdminReportsPage {
  private readonly api = inject(AdminReportsApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  protected readonly today = cairoToday();
  protected readonly tab = signal<Tab>('growth');
  protected readonly span = signal<Span>('30');
  protected readonly from = signal(daysBefore(this.today, 29));
  protected readonly to = signal(this.today);
  protected readonly growth = signal<PlatformGrowth | null>(null);
  protected readonly activity = signal<PlatformActivity | null>(null);
  protected readonly teachers = signal<PlatformTeachers | null>(null);
  protected readonly revenue = signal<PlatformRevenue | null>(null);
  protected readonly renewals = signal<PlatformRenewals | null>(null);
  /** The sheet the open tab exports, if any. */
  protected readonly sheetKind = computed(() =>
    this.tab() === 'teachers' ? 'teachers' : this.tab() === 'revenue' ? 'payments' : null,
  );
  protected readonly error = signal<string | null>(null);
  protected readonly downloading = signal(false);
  protected readonly sheetError = signal<string | null>(null);

  protected readonly tooLong = computed(
    () => (Date.parse(this.to()) - Date.parse(this.from())) / 86_400_000 >= REPORT_LIMITS.maxDays,
  );
  protected readonly tabs = computed(() => {
    const lang = this.language.lang();
    return (['growth', 'activity', 'teachers', 'revenue', 'renewals'] as const).map((value) => ({
      value,
      label: this.transloco.translate(`admin.reports.tab.${value}`, {}, lang),
    }));
  });
  protected readonly spans = computed(() => {
    const lang = this.language.lang();
    return (['7', '30', 'month', 'custom'] as const).map((value) => ({
      value,
      label: this.transloco.translate(`reports.span.${value}`, {}, lang),
    }));
  });
  private readonly filter = computed<PeriodFilter>(() => ({ from: this.from(), to: this.to() }));

  constructor() {
    effect(() => {
      this.tab();
      this.filter();
      untracked(() => void this.load());
    });
  }

  protected setSpan(span: Span): void {
    this.span.set(span);
    if (span === '7') this.from.set(daysBefore(this.today, 6));
    if (span === '30') this.from.set(daysBefore(this.today, 29));
    if (span === 'month') this.from.set(`${this.today.slice(0, 8)}01`);
    if (span !== 'custom') this.to.set(this.today);
  }

  protected async load(): Promise<void> {
    const tab = this.tab();
    if (tab !== 'renewals' && (this.tooLong() || !this.from() || !this.to())) return;
    const f = this.filter();
    this.error.set(null);
    try {
      if (tab === 'renewals') {
        this.renewals.set(null);
        this.renewals.set(await this.api.renewals());
      } else if (tab === 'revenue') {
        this.revenue.set(null);
        this.revenue.set(await this.api.revenue(f));
      } else if (tab === 'growth') {
        this.growth.set(null);
        this.growth.set(await this.api.growth(f));
      } else if (tab === 'activity') {
        this.activity.set(null);
        this.activity.set(await this.api.activity(f));
      } else {
        this.teachers.set(null);
        this.teachers.set(await this.api.teachers(f));
      }
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
    }
  }

  protected async download(): Promise<void> {
    const kind = this.sheetKind();
    if (!kind) return;
    this.downloading.set(true);
    this.sheetError.set(null);
    try {
      await this.api.sheet(kind, this.filter(), this.language.lang() === 'en' ? 'en' : 'ar');
    } catch (err) {
      this.sheetError.set(toApiError(err).messageKey);
    } finally {
      this.downloading.set(false);
    }
  }
}
