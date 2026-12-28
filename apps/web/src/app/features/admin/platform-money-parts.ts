import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  PLATFORM_REPORT_LIMITS,
  type PlatformRenewal,
  type PlatformRevenue,
  type ReportPoint,
  SUBSCRIPTION_STATES,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { BarChart } from '../../shared/ui/bar-chart';
import { Button } from '../../shared/ui/button';
import { LxMoneyPipe } from '../commerce/price-text';
import { ReportFigure } from '../reports/report-parts';

const DAY_MS = 86_400_000;

/**
 * What teachers paid the platform in the period, by plan and by how, the subscriptions' states
 * now, and teachers' sales to their students as platform totals only (M4.5c-2, D95).
 */
@Component({
  selector: 'app-platform-revenue',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, LxMoneyPipe, BarChart, Button, ReportFigure],
  host: { class: 'flex flex-col gap-4' },
  template: `
    @let r = report();
    <div class="grid gap-4 sm:grid-cols-3">
      <app-report-figure
        [label]="'admin.reports.revenue.paid' | transloco"
        [value]="r.payments.piasters | lxMoney"
        [hint]="'admin.reports.revenue.payments' | transloco: { n: (r.payments.count | lxNumber) }"
      />
      <app-report-figure
        [label]="'admin.reports.revenue.newPaid' | transloco"
        [value]="(r.newPaid | lxNumber) ?? ''"
        [hint]="'admin.reports.revenue.newPaidHint' | transloco"
      />
      <app-report-figure
        [label]="'admin.reports.revenue.renewals' | transloco"
        [value]="(r.renewals | lxNumber) ?? ''"
        [hint]="'admin.reports.revenue.renewalsHint' | transloco"
      />
    </div>

    <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
      <div class="flex flex-col gap-0.5">
        <h2 class="m-0 text-heading font-semibold">
          {{ 'admin.reports.revenue.chart.' + r.bucket | transloco }}
        </h2>
        <span class="text-tag text-muted">{{ 'admin.reports.revenue.chartHint' | transloco }}</span>
      </div>
      <app-bar-chart
        [points]="pounds(r.payments.series)"
        [bucket]="r.bucket"
        [label]="'admin.reports.revenue.chart.' + r.bucket | transloco"
        [format]="money"
      />
    </section>

    <div class="grid gap-4 lg:grid-cols-3">
      <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
        <h2 class="m-0 text-heading font-semibold">
          {{ 'admin.reports.revenue.byPlan' | transloco }}
        </h2>
        @if (!r.plans.length) {
          <p class="m-0 text-caption text-muted">{{ 'admin.reports.revenue.none' | transloco }}</p>
        } @else {
          <ul class="m-0 flex list-none flex-col gap-3 p-0">
            @for (p of allPlans() ? r.plans : r.plans.slice(0, planCount); track p.id) {
              <li class="flex flex-col gap-1.5">
                <div class="flex items-baseline justify-between gap-3 text-caption">
                  <span class="min-w-0 truncate font-medium"
                    ><bdi>{{ lang() === 'en' ? p.name.en : p.name.ar }}</bdi></span
                  >
                  <span class="num flex-none font-semibold">{{ p.piasters | lxMoney }}</span>
                </div>
                <span class="h-1.5 overflow-hidden rounded-full bg-track" aria-hidden="true"
                  ><span
                    class="block h-full rounded-full bg-ink/85"
                    [style.width.%]="share(p.piasters, planTop())"
                  ></span
                ></span>
                <span class="num text-tag text-muted">
                  {{ 'admin.reports.revenue.payments' | transloco: { n: (p.count | lxNumber) } }}
                  ·
                  {{ 'admin.reports.revenue.onPlan' | transloco: { n: (p.workspaces | lxNumber) } }}
                </span>
              </li>
            }
          </ul>
          @if (!allPlans() && r.plans.length > planCount) {
            <button
              appButton
              type="button"
              variant="outline"
              class="self-start"
              (click)="allPlans.set(true)"
            >
              {{
                'admin.reports.revenue.morePlans'
                  | transloco: { n: (r.plans.length - planCount | lxNumber) }
              }}
            </button>
          }
        }
      </section>

      <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
        <h2 class="m-0 text-heading font-semibold">
          {{ 'admin.reports.revenue.byMethod' | transloco }}
        </h2>
        @if (!r.methods.length) {
          <p class="m-0 text-caption text-muted">{{ 'admin.reports.revenue.none' | transloco }}</p>
        } @else {
          <ul class="m-0 flex list-none flex-col gap-3 p-0">
            @for (m of r.methods; track m.method) {
              <li class="flex flex-col gap-1.5">
                <div class="flex items-baseline justify-between gap-3 text-caption">
                  <span class="font-medium">{{
                    'admin.billing.method.' + m.method | transloco
                  }}</span>
                  <span class="num flex-none"
                    ><span class="font-semibold">{{ m.piasters | lxMoney }}</span>
                    <span class="text-tag text-muted">
                      ·
                      {{
                        'admin.reports.revenue.payments' | transloco: { n: (m.count | lxNumber) }
                      }}</span
                    ></span
                  >
                </div>
                <span class="h-1.5 overflow-hidden rounded-full bg-track" aria-hidden="true"
                  ><span
                    class="block h-full rounded-full bg-ink/85"
                    [style.width.%]="share(m.piasters, methodTop())"
                  ></span
                ></span>
              </li>
            }
          </ul>
        }
      </section>

      <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
        <h2 class="m-0 text-heading font-semibold">
          {{ 'admin.reports.revenue.states' | transloco }}
        </h2>
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          @for (s of states; track s) {
            <li class="flex items-center justify-between gap-3 text-body">
              <span [class.text-accent-text]="s === 'GRACE' && r.states[s] > 0">{{
                'admin.billing.state.' + s | transloco
              }}</span>
              <span class="num font-semibold">{{ r.states[s] | lxNumber }}</span>
            </li>
          }
        </ul>
      </section>
    </div>

    <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
      <div class="flex flex-col gap-0.5">
        <h2 class="m-0 text-heading font-semibold">
          {{ 'admin.reports.revenue.sales.title' | transloco }}
        </h2>
        <span class="text-tag text-muted">{{
          'admin.reports.revenue.sales.hint' | transloco
        }}</span>
      </div>
      <dl class="m-0 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        @for (s of r.sales.sources; track s.source) {
          <div class="flex flex-col gap-1 rounded-row bg-row px-3.5 py-3">
            <dt class="text-tag text-muted">
              {{ 'reports.sales.source.' + s.source | transloco }}
            </dt>
            <dd class="num m-0 text-heading font-semibold">{{ s.piasters | lxMoney }}</dd>
            <dd class="num m-0 text-tag text-muted">
              {{ 'reports.sales.count' | transloco: { n: (s.count | lxNumber) } }}
              @if (s.source !== 'RECEIPT') {
                · {{ 'reports.sales.atPrice' | transloco }}
              }
            </dd>
          </div>
        }
        <div class="flex flex-col gap-1 rounded-row bg-row px-3.5 py-3">
          <dt class="text-tag text-muted">
            {{ 'admin.reports.revenue.sales.pending' | transloco }}
          </dt>
          <dd class="num m-0 text-heading font-semibold">{{ r.sales.pending | lxNumber }}</dd>
          <dd class="m-0 text-tag text-muted">
            {{ 'admin.reports.revenue.sales.pendingHint' | transloco }}
          </dd>
        </div>
      </dl>
      <div class="flex flex-col gap-2">
        <h3 class="m-0 text-body font-semibold">
          {{ 'admin.reports.revenue.sales.chart.' + r.bucket | transloco }}
        </h3>
        <app-bar-chart
          [compact]="true"
          [points]="pounds(r.sales.series)"
          [bucket]="r.bucket"
          [label]="'admin.reports.revenue.sales.chart.' + r.bucket | transloco"
          [format]="money"
        />
      </div>
    </section>
  `,
})
export class PlatformRevenueView {
  private readonly language = inject(LanguageService);
  private readonly transloco = inject(TranslocoService);
  readonly report = input.required<PlatformRevenue>();
  protected readonly lang = this.language.lang;
  protected readonly states = SUBSCRIPTION_STATES;
  /** Plans shown at first; the rest behind a button. */
  protected readonly planCount = 5;
  protected readonly allPlans = signal(false);
  protected readonly planTop = computed(() =>
    Math.max(1, ...this.report().plans.map((p) => p.piasters)),
  );
  protected readonly methodTop = computed(() =>
    Math.max(1, ...this.report().methods.map((m) => m.piasters)),
  );

  /** The charts count pounds, so their guide lines read in pounds. */
  protected pounds(series: ReportPoint[]): ReportPoint[] {
    return series.map((p) => ({ at: p.at, value: p.value / 100 }));
  }

  protected readonly money = (v: number) =>
    this.transloco.translate('pricing.money', {
      amount: this.language.formatNumber(v, { maximumFractionDigits: 2 }),
    });

  protected share(piasters: number, top: number): number {
    return (piasters / top) * 100;
  }
}

/**
 * Workspaces to remind about renewing (M4.5c-2): grace days first, then paid time or trials
 * ending within 30 days. Counted on every visit; renewed ones are left out.
 */
@Component({
  selector: 'app-platform-renewals',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxDatePipe, LxNumberPipe, LxCountPipe, Button],
  host: { class: 'flex flex-col gap-3 rounded-card bg-card p-5 shadow-card' },
  template: `
    <div class="flex flex-col gap-0.5">
      <h2 class="m-0 text-heading font-semibold">
        {{ 'admin.reports.renewals.title' | transloco: { n: days } }}
        @if (renewals().length) {
          <span class="num text-caption font-normal text-muted">
            ({{ renewals().length | lxNumber }})</span
          >
        }
      </h2>
      <span class="text-tag text-muted">{{ 'admin.reports.renewals.hint' | transloco }}</span>
    </div>
    @if (!renewals().length) {
      <p class="m-0 text-caption text-muted">
        {{ 'admin.reports.renewals.none' | transloco: { n: days } }}
      </p>
    } @else {
      <ul class="m-0 flex list-none flex-col gap-2 p-0">
        @for (r of renewals().slice(0, shown()); track r.id) {
          <li>
            <a
              [routerLink]="['/admin/workspaces', r.id]"
              class="flex flex-wrap items-center justify-between gap-3 rounded-row border-s-4 bg-row px-3.5 py-3 text-fg no-underline hover:bg-track"
              [class]="r.state === 'GRACE' ? 'border-accent' : 'border-transparent'"
            >
              <span class="flex min-w-0 flex-col">
                <span class="truncate font-medium"
                  ><bdi>{{ r.name }}</bdi></span
                >
                <span class="truncate text-tag text-muted"
                  ><bdi>{{ r.owner }}</bdi> ·
                  <bdi>{{ lang() === 'en' ? r.plan.en : r.plan.ar }}</bdi> ·
                  {{ 'admin.billing.state.' + r.state | transloco }}</span
                >
              </span>
              <span class="flex flex-none flex-col items-end text-caption">
                @if (r.state === 'GRACE') {
                  <span class="font-semibold text-accent-text">{{
                    'admin.reports.renewals.graceLeft'
                      | transloco: { days: (left(r.graceEndsAt) | lxCount: 'pricing.dayCount') }
                  }}</span>
                  <span class="num text-tag text-muted">{{
                    'admin.reports.renewals.ended' | transloco: { date: (r.endsAt | lxDate) }
                  }}</span>
                } @else {
                  <span class="font-semibold">{{
                    'admin.reports.renewals.left'
                      | transloco: { days: (left(r.endsAt) | lxCount: 'pricing.dayCount') }
                  }}</span>
                  <span class="num text-tag text-muted">{{
                    'admin.reports.renewals.ends' | transloco: { date: (r.endsAt | lxDate) }
                  }}</span>
                }
              </span>
            </a>
          </li>
        }
      </ul>
      @if (shown() < renewals().length) {
        <button
          appButton
          type="button"
          variant="outline"
          class="self-start"
          (click)="shown.update((n) => n + pageSize)"
        >
          {{ 'admin.reports.teachers.more' | transloco }}
        </button>
      }
    }
  `,
})
export class PlatformRenewalsView {
  /** Rows shown at first, and added by "show more". */
  protected readonly pageSize = 50;
  protected readonly shown = signal(this.pageSize);
  readonly renewals = input.required<PlatformRenewal[]>();
  protected readonly lang = inject(LanguageService).lang;
  protected readonly days = PLATFORM_REPORT_LIMITS.renewalDays;

  /** Whole days from now until `iso`, at least 0. */
  protected left(iso: string): number {
    return Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / DAY_MS));
  }
}
