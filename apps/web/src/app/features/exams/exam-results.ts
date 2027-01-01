import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { type ExamResults, RESULT_BANDS } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { ResultsApi } from './results.api';

/**
 * An exam's results for the team (M3.3b): headline numbers, the spread of best marks, how each
 * question went (hardest first), every student's best mark, and who has not sat it. One hue
 * throughout: these are amounts of one thing, not categories.
 */
@Component({
  selector: 'app-exam-results',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    LxNumberPipe,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  host: { class: 'block' },
  template: `
    @if (loadError(); as e) {
      <section class="rounded-card bg-card shadow-card">
        <app-error-state [messageKey]="e" (retry)="load()" />
      </section>
    } @else if (!results()) {
      <section class="rounded-card bg-card p-6 shadow-card">
        <app-skeleton-rows [rows]="5" />
      </section>
    } @else if (results(); as r) {
      @if (!r.sat) {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state
            icon="chart"
            [title]="'results.none' | transloco"
            [body]="'results.noneBody' | transloco: { n: (r.notSat.length | lxNumber) }"
          />
        </section>
      } @else {
        <div class="flex flex-col gap-4">
          <!-- Headline numbers. -->
          <div class="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div class="flex flex-col gap-1 rounded-card bg-card p-4 shadow-card">
              <span class="text-caption text-muted">{{
                (assignment() ? 'assignments.stats.total' : 'results.sat') | transloco
              }}</span>
              <span class="num text-kpi font-semibold"
                >{{ r.sat | lxNumber }}
                <span class="text-caption font-normal text-muted"
                  >/ {{ r.sat + r.notSat.length | lxNumber }}</span
                ></span
              >
            </div>
            <div class="flex flex-col gap-1 rounded-card bg-card p-4 shadow-card">
              <span class="text-caption text-muted">{{ 'results.average' | transloco }}</span>
              <span class="num text-kpi font-semibold"
                >{{ r.average | lxNumber }}
                <span class="text-caption font-normal text-muted"
                  >/ {{ r.totalPoints | lxNumber }}</span
                ></span
              >
            </div>
            <div class="flex flex-col gap-1 rounded-card bg-card p-4 shadow-card">
              <span class="text-caption text-muted">{{ 'results.range' | transloco }}</span>
              <span class="num text-kpi font-semibold" dir="ltr"
                >{{ r.lowest | lxNumber }} – {{ r.highest | lxNumber }}</span
              >
            </div>
            <div class="flex flex-col gap-1 rounded-card bg-card p-4 shadow-card">
              @if (r.passedCount !== null) {
                <span class="text-caption text-muted">{{ 'results.passed' | transloco }}</span>
                <span class="num text-kpi font-semibold"
                  >{{ r.passedCount | lxNumber }}
                  <span class="text-caption font-normal text-muted"
                    >/ {{ r.sat | lxNumber }}</span
                  ></span
                >
              } @else if (assignment()) {
                <span class="text-caption text-muted">{{
                  'assignments.stats.late' | transloco
                }}</span>
                <span class="num text-kpi font-semibold">{{ lateCount(r) | lxNumber }}</span>
              } @else {
                <span class="text-caption text-muted">{{ 'results.attempts' | transloco }}</span>
                <span class="num text-kpi font-semibold">{{ r.attempts | lxNumber }}</span>
              }
            </div>
          </div>
          @if (r.pendingEssays) {
            <a
              [routerLink]="['../../../../grading']"
              class="flex items-center gap-2 self-start rounded-row bg-card px-4 py-2.5 text-caption text-fg no-underline shadow-card hover:bg-row"
            >
              <app-icon name="pencil" [size]="15" />
              <span class="num">{{ r.pendingEssays | lxCount: 'results.pendingEssays' }}</span>
            </a>
          }

          <div class="grid items-start gap-4 lg:grid-cols-2">
            <!-- Spread of best marks: students per tenth of the total. -->
            <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <h3 class="m-0 text-body font-semibold">{{ 'results.spread' | transloco }}</h3>
              <div class="flex h-48 items-end gap-0.5 pt-8" dir="ltr" role="list">
                @for (n of r.bands; track $index; let i = $index) {
                  <div
                    class="group relative flex h-full flex-1 flex-col items-center justify-end"
                    role="listitem"
                    [attr.aria-label]="bandLabel(i) + ': ' + n"
                  >
                    @if (n) {
                      <span class="num mb-1 text-tag text-muted">{{ n | lxNumber }}</span>
                    }
                    <span
                      class="block w-full max-w-7 rounded-t-[4px] bg-ink transition-opacity group-hover:opacity-80"
                      [style.height.%]="barHeight(n)"
                      [class.min-h-px]="!n"
                    ></span>
                    <span
                      class="pointer-events-none absolute bottom-full z-10 mb-1 hidden rounded-row bg-ink px-2 py-1 text-tag whitespace-nowrap text-on-ink group-hover:block"
                      [class.left-0]="i < 2"
                      [class.right-0]="i > 7"
                      >{{ bandLabel(i) }} · {{ n | lxCount: 'results.studentCount' }}</span
                    >
                  </div>
                }
              </div>
              <div class="num flex justify-between text-tag text-muted" dir="ltr">
                <span>0%</span><span>50%</span><span>100%</span>
              </div>
            </section>

            <!-- How each question went, hardest first. -->
            <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <h3 class="m-0 text-body font-semibold">{{ 'results.questions' | transloco }}</h3>
              <ol class="m-0 flex list-none flex-col gap-3 p-0">
                @for (q of hardest(); track q.id) {
                  <li class="flex flex-col gap-1.5" [title]="q.body">
                    <div class="flex items-baseline gap-2">
                      <span class="num flex-none text-tag font-medium text-muted">{{
                        'exams.questionN' | transloco: { n: (q.n | lxNumber) }
                      }}</span>
                      <span class="min-w-0 flex-1 truncate text-caption"
                        ><bdi>{{ q.body }}</bdi></span
                      >
                      <span class="num flex-none text-caption font-semibold">{{
                        q.percent === null ? '–' : (q.percent | lxNumber) + '%'
                      }}</span>
                    </div>
                    <span class="block h-2 overflow-hidden rounded-full bg-row">
                      <span
                        class="block h-full rounded-full bg-ink"
                        [style.width.%]="q.percent ?? 0"
                      ></span>
                    </span>
                  </li>
                }
              </ol>
              <p class="m-0 text-tag text-muted">{{ 'results.questionsHint' | transloco }}</p>
            </section>
          </div>

          <!-- Every student's best mark. -->
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <h3 class="m-0 text-body font-semibold">
              {{ r.students.length | lxCount: 'results.studentsTitle' }}
            </h3>
            <div class="overflow-x-auto">
              <table class="w-full border-collapse text-caption">
                <thead>
                  <tr class="text-start text-muted">
                    <th class="py-2 pe-3 text-start font-medium">
                      {{ 'results.col.student' | transloco }}
                    </th>
                    <th class="py-2 pe-3 text-start font-medium">
                      {{ 'results.col.best' | transloco }}
                    </th>
                    @if (!assignment()) {
                      <th class="py-2 pe-3 text-start font-medium">
                        {{ 'results.col.attempts' | transloco }}
                      </th>
                      <th class="py-2 pe-3 text-start font-medium">
                        {{ 'results.col.away' | transloco }}
                      </th>
                    }
                    <th class="py-2 text-start font-medium">
                      {{ 'results.col.last' | transloco }}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  @for (s of r.students; track s.student.id) {
                    <tr class="border-t border-line">
                      <td class="py-2.5 pe-3 font-medium">
                        <bdi>{{ s.student.name }}</bdi>
                      </td>
                      <td class="num py-2.5 pe-3">
                        <span class="flex flex-wrap items-center gap-2">
                          <span class="font-semibold">{{ s.best | lxNumber }}</span>
                          <span class="text-muted">/ {{ s.maxScore | lxNumber }}</span>
                          @if (s.passed !== null) {
                            <span
                              class="rounded-full px-2 py-0.5 text-tag font-medium"
                              [class]="
                                s.passed
                                  ? 'bg-positive-soft text-positive'
                                  : 'bg-accent-soft text-accent-text'
                              "
                              >{{
                                (s.passed ? 'exams.take.passed' : 'results.failed') | transloco
                              }}</span
                            >
                          } @else if (s.pendingEssays) {
                            <span class="rounded-full bg-row px-2 py-0.5 text-tag text-muted">{{
                              'exams.take.pending' | transloco
                            }}</span>
                          }
                          @if (s.late) {
                            <!-- A questions assignment sent after its due time (M3.5b). -->
                            <span
                              class="rounded-full bg-accent-soft px-2 py-0.5 text-tag font-medium text-accent-text"
                              >{{ 'assignments.late' | transloco }}</span
                            >
                          }
                        </span>
                      </td>
                      @if (!assignment()) {
                        <td class="num py-2.5 pe-3">{{ s.attempts | lxNumber }}</td>
                        <td class="num py-2.5 pe-3" [class.text-muted]="!s.awayCount">
                          {{ s.awayCount | lxNumber }}
                        </td>
                      }
                      <td class="num py-2.5 text-muted">{{ s.lastSubmittedAt | lxDate: when }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            @if (!assignment()) {
              <p class="m-0 text-tag text-muted">{{ 'results.awayHint' | transloco }}</p>
            }
          </section>

          @if (r.notSat.length) {
            <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <h3 class="m-0 text-body font-semibold">
                {{ r.notSat.length | lxCount: 'results.notSat' }}
              </h3>
              <ul class="m-0 flex list-none flex-wrap gap-2 p-0">
                @for (s of r.notSat; track s.id) {
                  <li class="rounded-full bg-row px-3 py-1 text-caption">
                    <bdi>{{ s.name }}</bdi>
                  </li>
                }
              </ul>
            </section>
          }
        </div>
      }
    }
  `,
})
export class ExamResultsView implements OnInit {
  private readonly api = inject(ResultsApi);

  readonly examId = input.required<string>();
  /** A questions assignment (M3.5b): one send per student, and leaving the page is not counted. */
  readonly assignment = input(false);

  protected lateCount(r: ExamResults): number {
    return r.students.filter((s) => s.late).length;
  }

  protected readonly results = signal<ExamResults | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly when = { dateStyle: 'medium', timeStyle: 'short' } as const;

  protected readonly hardest = computed(() =>
    (this.results()?.questions ?? [])
      .map((q, i) => ({ ...q, n: i + 1 }))
      .sort((a, b) => (a.percent ?? 101) - (b.percent ?? 101) || a.n - b.n),
  );
  private readonly most = computed(() => Math.max(1, ...(this.results()?.bands ?? [])));

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.results.set(await this.api.exam(this.examId()));
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected barHeight(n: number): number {
    // Room is kept above the tallest bar for its count.
    return (n / this.most()) * 85;
  }

  protected bandLabel(i: number): string {
    const step = 100 / RESULT_BANDS;
    return i === RESULT_BANDS - 1 ? `${i * step}–100%` : `${i * step}–${(i + 1) * step - 1}%`;
  }
}
