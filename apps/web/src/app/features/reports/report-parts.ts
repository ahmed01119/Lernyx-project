import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { MarksReport, SalesReport, StudentsReport } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';
import { LxNumberPipe } from '../../core/i18n/format.pipes';
import { BarChart } from '../../shared/ui/bar-chart';
import { Icon } from '../../shared/ui/icon';
import { LxMoneyPipe } from '../commerce/price-text';

/** A big number with its label, for the top of a report. */
@Component({
  selector: 'app-report-figure',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-1 rounded-card bg-card p-5 shadow-card' },
  template: `
    <span class="text-caption text-muted">{{ label() }}</span>
    <span class="num text-title font-semibold">{{ value() }}</span>
    @if (hint()) {
      <span class="text-tag text-muted">{{ hint() }}</span>
    }
  `,
})
export class ReportFigure {
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  readonly hint = input('');
}

/** Students in the period (M4.5a): how many, the new ones per day, and each course. */
@Component({
  selector: 'app-students-report',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, BarChart, ReportFigure],
  host: { class: 'flex flex-col gap-4' },
  template: `
    @let r = report();
    <div class="grid gap-4 sm:grid-cols-2">
      <app-report-figure
        [label]="'reports.students.holders' | transloco"
        [value]="(r.holders | lxNumber) ?? ''"
      />
      <app-report-figure
        [label]="'reports.students.added' | transloco"
        [value]="(r.added | lxNumber) ?? ''"
      />
    </div>
    <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
      <h2 class="m-0 text-heading font-semibold">
        {{ 'reports.students.chart.' + r.bucket | transloco }}
      </h2>
      <app-bar-chart
        [points]="r.addedSeries"
        [bucket]="r.bucket"
        [label]="'reports.students.chart.' + r.bucket | transloco"
        [format]="count"
      />
    </section>
    <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
      <h2 class="m-0 text-heading font-semibold">{{ 'reports.students.courses' | transloco }}</h2>
      @if (!r.courses.length) {
        <p class="m-0 text-caption text-muted">{{ 'reports.students.none' | transloco }}</p>
      } @else {
        <div class="-mx-2 overflow-x-auto">
          <table class="w-full min-w-[40rem] border-collapse text-caption">
            <thead>
              <tr class="text-tag text-muted">
                <th class="px-2 py-2 text-start font-medium">{{ 'reports.course' | transloco }}</th>
                <th class="px-2 py-2 text-end font-medium">
                  {{ 'reports.students.holdersCol' | transloco }}
                </th>
                <th class="px-2 py-2 text-end font-medium">
                  {{ 'reports.students.addedCol' | transloco }}
                </th>
                <th class="px-2 py-2 text-end font-medium">
                  {{ 'reports.students.watchedCol' | transloco }}
                </th>
                <th class="px-2 py-2 text-start font-medium">
                  {{ 'reports.students.progressCol' | transloco }}
                </th>
                <th class="px-2 py-2 text-end font-medium">
                  {{ 'reports.students.endedCol' | transloco }}
                </th>
              </tr>
            </thead>
            <tbody>
              @for (c of r.courses; track c.course.id) {
                <tr class="border-t border-line">
                  <td class="px-2 py-2.5 font-medium">
                    <bdi>{{ c.course.title }}</bdi>
                  </td>
                  <td class="num px-2 py-2.5 text-end">{{ c.holders | lxNumber }}</td>
                  <td class="num px-2 py-2.5 text-end">{{ c.added | lxNumber }}</td>
                  <td class="num px-2 py-2.5 text-end">{{ c.watchedWeek | lxNumber }}</td>
                  <td class="px-2 py-2.5">
                    @if (c.progress !== null) {
                      <span class="flex items-center gap-2">
                        <span
                          class="h-1.5 w-24 overflow-hidden rounded-full bg-track"
                          aria-hidden="true"
                          ><span
                            class="block h-full rounded-full bg-positive"
                            [style.width.%]="c.progress"
                          ></span
                        ></span>
                        <span class="num text-tag text-muted">{{ percent(c.progress) }}</span>
                      </span>
                    } @else {
                      <span class="text-muted">–</span>
                    }
                  </td>
                  <td class="num px-2 py-2.5 text-end">{{ c.ended | lxNumber }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
})
export class StudentsReportView {
  private readonly language = inject(LanguageService);
  readonly report = input.required<StudentsReport>();
  protected readonly count = (v: number) => this.language.formatNumber(v);
  protected percent(v: number): string {
    return this.language.formatNumber(v / 100, { style: 'percent' });
  }
}

/** Exams and assignments sent in the period (M4.5a). */
@Component({
  selector: 'app-marks-report',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, Icon],
  host: { class: 'block rounded-card bg-card p-5 shadow-card' },
  template: `
    @let items = report().items;
    @if (!items.length) {
      <p class="m-0 text-caption text-muted">{{ 'reports.marks.none' | transloco }}</p>
    } @else {
      <div class="-mx-2 overflow-x-auto">
        <table class="w-full min-w-[44rem] border-collapse text-caption">
          <thead>
            <tr class="text-tag text-muted">
              <th class="px-2 py-2 text-start font-medium">
                {{ 'reports.marks.item' | transloco }}
              </th>
              <th class="px-2 py-2 text-end font-medium">{{ 'reports.marks.sat' | transloco }}</th>
              <th class="px-2 py-2 text-start font-medium">
                {{ 'reports.marks.average' | transloco }}
              </th>
              <th class="px-2 py-2 text-end font-medium">
                {{ 'reports.marks.passed' | transloco }}
              </th>
              <th class="px-2 py-2 text-end font-medium">
                {{ 'reports.marks.missed' | transloco }}
              </th>
              <th class="px-2 py-2 text-end font-medium">
                {{ 'reports.marks.waiting' | transloco }}
              </th>
            </tr>
          </thead>
          <tbody>
            @for (i of items; track i.id) {
              <tr class="border-t border-line">
                <td class="px-2 py-2.5">
                  <span class="flex items-center gap-2">
                    <app-icon
                      [name]="i.kind === 'EXAM' ? 'exam' : 'homework'"
                      [size]="15"
                      class="flex-none text-muted"
                    />
                    <span class="flex min-w-0 flex-col">
                      <bdi class="font-medium">{{ i.title }}</bdi>
                      <bdi class="text-tag text-muted">{{ i.course.title }}</bdi>
                    </span>
                  </span>
                </td>
                <td class="num px-2 py-2.5 text-end">{{ i.sat | lxNumber }}</td>
                <td class="px-2 py-2.5">
                  @if (i.average !== null) {
                    <span class="flex items-center gap-2">
                      <span
                        class="h-1.5 w-20 overflow-hidden rounded-full bg-track"
                        aria-hidden="true"
                        ><span
                          class="block h-full rounded-full"
                          [class]="i.average >= 50 ? 'bg-positive' : 'bg-accent'"
                          [style.width.%]="i.average"
                        ></span
                      ></span>
                      <span class="num text-tag">{{ percent(i.average) }}</span>
                    </span>
                  } @else {
                    <span class="text-muted">–</span>
                  }
                </td>
                <td class="num px-2 py-2.5 text-end">
                  {{ i.passed === null ? '–' : (i.passed | lxNumber) }}
                </td>
                <td class="num px-2 py-2.5 text-end" [class.text-accent-text]="!!i.missed">
                  {{ i.missed === null ? '–' : (i.missed | lxNumber) }}
                </td>
                <td class="num px-2 py-2.5 text-end">{{ i.waiting | lxNumber }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
})
export class MarksReportView {
  private readonly language = inject(LanguageService);
  readonly report = input.required<MarksReport>();
  protected percent(v: number): string {
    return this.language.formatNumber(v / 100, { style: 'percent' });
  }
}

/** Sales in the period (M4.5a): by how, over time, and by course or book. */
@Component({
  selector: 'app-sales-report',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxNumberPipe, LxMoneyPipe, BarChart, ReportFigure],
  host: { class: 'flex flex-col gap-4' },
  template: `
    @let r = report();
    <div class="grid gap-4 sm:grid-cols-3">
      @for (s of r.sources; track s.source) {
        <app-report-figure
          [label]="'reports.sales.source.' + s.source | transloco"
          [value]="s.piasters | lxMoney"
          [hint]="
            ('reports.sales.count' | transloco: { n: (s.count | lxNumber) }) +
            (s.source === 'RECEIPT' ? '' : ' · ' + ('reports.sales.atPrice' | transloco))
          "
        />
      }
    </div>
    <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
      <div class="flex flex-col gap-0.5">
        <h2 class="m-0 text-heading font-semibold">
          {{ 'reports.sales.chart.' + r.bucket | transloco }}
        </h2>
        <span class="text-tag text-muted">{{ 'reports.sales.chartHint' | transloco }}</span>
      </div>
      <app-bar-chart
        [points]="pounds()"
        [bucket]="r.bucket"
        [label]="'reports.sales.chart.' + r.bucket | transloco"
        [format]="money"
      />
    </section>
    <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
      <h2 class="m-0 text-heading font-semibold">{{ 'reports.sales.targets' | transloco }}</h2>
      @if (!r.targets.length) {
        <p class="m-0 text-caption text-muted">{{ 'reports.sales.none' | transloco }}</p>
      } @else {
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          @for (t of r.targets; track t.target.kind + t.target.id) {
            <li class="flex flex-col gap-1.5">
              <div class="flex items-baseline justify-between gap-3 text-caption">
                <span class="min-w-0 truncate"
                  ><span class="text-tag text-muted"
                    >{{ 'students.kind.' + t.target.kind | transloco }} ·</span
                  >
                  <bdi class="font-medium">{{ t.target.title }}</bdi></span
                >
                <span class="num flex-none"
                  ><span class="font-semibold">{{ t.piasters | lxMoney }}</span>
                  <span class="text-tag text-muted">
                    · {{ 'reports.sales.count' | transloco: { n: (t.count | lxNumber) } }}</span
                  ></span
                >
              </div>
              <span class="h-1.5 overflow-hidden rounded-full bg-track" aria-hidden="true"
                ><span
                  class="block h-full rounded-full bg-ink/85"
                  [style.width.%]="share(t.piasters)"
                ></span
              ></span>
            </li>
          }
        </ul>
      }
    </section>
  `,
})
export class SalesReportView {
  private readonly language = inject(LanguageService);
  private readonly transloco = inject(TranslocoService);
  readonly report = input.required<SalesReport>();

  /** The chart counts pounds, so its guide lines read in pounds. */
  protected readonly pounds = computed(() =>
    this.report().series.map((p) => ({ at: p.at, value: p.value / 100 })),
  );
  private readonly top = computed(() =>
    Math.max(1, ...this.report().targets.map((t) => t.piasters)),
  );
  protected readonly money = (v: number) =>
    this.transloco.translate('pricing.money', {
      amount: this.language.formatNumber(v, { maximumFractionDigits: 2 }),
    });

  protected share(piasters: number): number {
    return (piasters / this.top()) * 100;
  }
}
