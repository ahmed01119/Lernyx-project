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
  type MarksReport,
  type Permission,
  REPORT_LIMITS,
  type SalesReport,
  type StudentsReport,
} from '@edu/shared';
import { NgTemplateOutlet } from '@angular/common';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Segmented } from '../../shared/ui/segmented';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { MarksReportView, SalesReportView, StudentsReportView } from './report-parts';
import { type ReportFilter, ReportsApi } from './reports.api';

type Tab = 'students' | 'marks' | 'sales';
type Span = '7' | '30' | 'month' | 'custom';

/** A Cairo day `days` before another (YYYY-MM-DD). */
function daysBefore(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

/**
 * The teacher's reports (M4.5a, D95): students, marks and sales over a period, by course, with
 * their Excel sheets. Needs `reports.view`; sales `reports.financial.view`.
 */
@Component({
  selector: 'app-reports-page',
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
    StudentsReportView,
    MarksReportView,
    SalesReportView,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-end justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'reports.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'reports.subtitle' | transloco }}</p>
        </div>
        @if (canSheet()) {
          <button
            appButton
            type="button"
            variant="outline"
            [disabled]="tab() === 'marks' && !courseId()"
            [loading]="downloading()"
            [title]="
              tab() === 'marks' && !courseId() ? ('reports.sheet.pickCourse' | transloco) : ''
            "
            (click)="download()"
          >
            <app-icon name="download" [size]="17" class="me-1.5" />{{
              'reports.sheet.' + tab() | transloco
            }}
          </button>
        }
      </div>

      <div class="flex flex-col gap-3 rounded-card bg-card p-4 shadow-card">
        <app-segmented
          class="max-w-md"
          [options]="tabs()"
          [value]="tab()"
          [label]="'reports.tabsLabel' | transloco"
          (valueChange)="tab.set($event)"
        />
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
          <label class="flex min-w-48 flex-1 flex-col gap-1 text-tag text-muted sm:max-w-xs">
            {{ 'reports.course' | transloco }}
            <select
              class="lx-input h-10"
              [value]="courseId()"
              (change)="courseId.set($any($event.target).value)"
            >
              <option value="">{{ 'reports.allCourses' | transloco }}</option>
              @for (c of courses(); track c.id) {
                <option [value]="c.id">{{ c.title }}</option>
              }
            </select>
          </label>
        </div>
        @if (tooLong()) {
          <p class="m-0 text-caption text-accent-text" role="alert">
            {{ 'reports.tooLong' | transloco }}
          </p>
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
          @case ('students') {
            @if (students(); as r) {
              <app-students-report [report]="r" />
            } @else {
              <ng-container [ngTemplateOutlet]="loading" />
            }
          }
          @case ('marks') {
            @if (marks(); as r) {
              <app-marks-report [report]="r" />
            } @else {
              <ng-container [ngTemplateOutlet]="loading" />
            }
          }
          @case ('sales') {
            @if (sales(); as r) {
              <app-sales-report [report]="r" />
            } @else {
              <ng-container [ngTemplateOutlet]="loading" />
            }
          }
        }
      }
    </div>

    <ng-template #loading>
      <section class="rounded-card bg-card p-5 shadow-card">
        <app-skeleton-rows [rows]="5" />
      </section>
    </ng-template>
  `,
})
export class ReportsPage {
  private readonly api = inject(ReportsApi);
  private readonly workspace = inject(WorkspaceContext);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  protected readonly today = cairoToday();
  protected readonly tab = signal<Tab>('students');
  protected readonly span = signal<Span>('30');
  protected readonly from = signal(daysBefore(this.today, 29));
  protected readonly to = signal(this.today);
  protected readonly courseId = signal('');
  protected readonly courses = signal<{ id: string; title: string }[]>([]);
  protected readonly students = signal<StudentsReport | null>(null);
  protected readonly marks = signal<MarksReport | null>(null);
  protected readonly sales = signal<SalesReport | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly downloading = signal(false);
  protected readonly sheetError = signal<string | null>(null);

  protected readonly canMoney = computed(() => this.workspace.can('reports.financial.view'));
  protected readonly canSheet = computed(() => {
    const can = (p: Permission) => this.workspace.can(p);
    switch (this.tab()) {
      case 'students':
        return can('students.export');
      case 'marks':
        return can('reports.export');
      case 'sales':
        return can('reports.export') && can('reports.financial.view');
    }
  });
  protected readonly tooLong = computed(
    () => (Date.parse(this.to()) - Date.parse(this.from())) / 86_400_000 >= REPORT_LIMITS.maxDays,
  );
  protected readonly tabs = computed(() => {
    const lang = this.language.lang();
    const t = (k: string) => this.transloco.translate(`reports.tab.${k}`, {}, lang);
    const list: { value: Tab; label: string }[] = [
      { value: 'students', label: t('students') },
      { value: 'marks', label: t('marks') },
    ];
    if (this.canMoney()) list.push({ value: 'sales', label: t('sales') });
    return list;
  });
  protected readonly spans = computed(() => {
    const lang = this.language.lang();
    return (['7', '30', 'month', 'custom'] as const).map((value) => ({
      value,
      label: this.transloco.translate(`reports.span.${value}`, {}, lang),
    }));
  });
  private readonly filter = computed<ReportFilter>(() => ({
    from: this.from(),
    to: this.to(),
    courseId: this.courseId() || undefined,
  }));

  constructor() {
    void this.api.courses().then(
      (list) => this.courses.set(list),
      () => this.courses.set([]),
    );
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
    if (this.tooLong() || !this.from() || !this.to()) return;
    const tab = this.tab();
    const f = this.filter();
    this.error.set(null);
    try {
      if (tab === 'students') {
        this.students.set(null);
        this.students.set(await this.api.students(f));
      } else if (tab === 'marks') {
        this.marks.set(null);
        this.marks.set(await this.api.marks(f));
      } else {
        this.sales.set(null);
        this.sales.set(await this.api.sales(f));
      }
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
    }
  }

  protected async download(): Promise<void> {
    const tab = this.tab();
    const lang = this.language.lang() === 'en' ? 'en' : 'ar';
    const courseId = this.courseId() || undefined;
    this.downloading.set(true);
    this.sheetError.set(null);
    try {
      if (tab === 'students') {
        await this.api.sheet('students', { courseId, lang }, `students-${this.today}.xlsx`);
      } else if (tab === 'marks' && courseId) {
        await this.api.sheet('marks', { courseId, lang }, `marks-${this.today}.xlsx`);
      } else if (tab === 'sales') {
        await this.api.sheet(
          'sales',
          { ...this.filter(), lang },
          `sales-${this.from()}-${this.to()}.xlsx`,
        );
      }
    } catch (err) {
      this.sheetError.set(toApiError(err).messageKey);
    } finally {
      this.downloading.set(false);
    }
  }
}
