import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { PERFORMANCE_LIMITS, type StudentCourse, type StudentPerformance } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { ErrorState, SkeletonRows } from '../../shared/ui/states';
import { StudentPageApi } from './student-page.api';

/**
 * How a student does in one course (M10.2, D120), on their page: facts the platform works out,
 * and a summary AI writes from them when somebody of the team asks, once the owner allowed it.
 */
@Component({
  selector: 'app-student-performance',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, LxNumberPipe, Alert, Button, Icon, ErrorState, SkeletonRows],
  host: { class: 'block' },
  template: `
    <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="m-0 text-heading font-semibold">{{ 'performance.title' | transloco }}</h2>
        @if (options().length > 1) {
          <select
            class="lx-input h-10 w-full sm:w-auto sm:max-w-[260px]"
            [attr.aria-label]="'performance.course' | transloco"
            (change)="courseId.set($any($event.target).value)"
          >
            @for (c of options(); track c.id) {
              <option [value]="c.id" [selected]="c.id === courseId()">{{ c.title }}</option>
            }
          </select>
        }
      </div>

      @if (loadError(); as e) {
        <app-error-state [messageKey]="e" (retry)="load(studentId(), courseId())" />
      } @else if (data(); as d) {
        <!-- What the platform knows -->
        <dl class="m-0 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div class="flex flex-col gap-0.5 rounded-row bg-row px-3 py-2.5">
            <dt class="text-tag text-muted">{{ 'performance.average' | transloco }}</dt>
            <dd class="num m-0 text-heading font-semibold">
              {{ d.facts.average === null ? '—' : (d.facts.average | lxNumber) + '%' }}
            </dd>
          </div>
          <div class="flex flex-col gap-0.5 rounded-row bg-row px-3 py-2.5">
            <dt class="text-tag text-muted">{{ 'performance.lessons' | transloco }}</dt>
            <dd class="num m-0 text-heading font-semibold">
              @if (d.facts.lessons.out) {
                {{ d.facts.lessons.finished | lxNumber }} / {{ d.facts.lessons.out | lxNumber }}
              } @else {
                —
              }
            </dd>
          </div>
          <div class="flex flex-col gap-0.5 rounded-row bg-row px-3 py-2.5">
            <dt class="text-tag text-muted">{{ 'performance.live' | transloco }}</dt>
            <dd class="num m-0 text-heading font-semibold">
              @if (d.facts.live.held) {
                {{ d.facts.live.attended | lxNumber }} / {{ d.facts.live.held | lxNumber }}
              } @else {
                —
              }
            </dd>
          </div>
          @if (d.facts.groups; as g) {
            <div class="flex flex-col gap-0.5 rounded-row bg-row px-3 py-2.5" data-facts-groups>
              <dt class="text-tag text-muted">{{ 'performance.groups' | transloco }}</dt>
              <dd class="num m-0 text-heading font-semibold">
                @if (g.held) {
                  {{ g.attended | lxNumber }} / {{ g.held | lxNumber }}
                  <span class="block text-tag font-normal text-muted">{{
                    'performance.groupsDetail'
                      | transloco: { late: (g.late | lxNumber), absent: (g.absent | lxNumber) }
                  }}</span>
                } @else {
                  —
                }
              </dd>
            </div>
          }
          <div class="flex flex-col gap-0.5 rounded-row bg-row px-3 py-2.5">
            <dt class="text-tag text-muted">{{ 'performance.watched' | transloco }}</dt>
            <dd class="num m-0 text-body font-semibold">
              {{ d.facts.lastWatchedAt ? (d.facts.lastWatchedAt | lxDate) : '—' }}
            </dd>
          </div>
        </dl>

        @if (d.facts.trend; as t) {
          <p class="num m-0 flex flex-wrap items-center gap-2 text-caption">
            <span
              class="rounded-full px-2.5 py-0.5 text-tag font-semibold"
              [class]="
                t.direction === 'UP'
                  ? 'bg-positive-soft text-positive'
                  : t.direction === 'DOWN'
                    ? 'bg-accent-soft text-accent-text'
                    : 'bg-row text-muted'
              "
              >{{ 'performance.trend.' + t.direction | transloco }}</span
            >
            {{
              'performance.trendText'
                | transloco: { latest: (t.latest | lxNumber), earlier: (t.earlier | lxNumber) }
            }}
          </p>
        }

        @if (d.facts.marks.length) {
          <ul class="m-0 flex list-none flex-col gap-2 p-0">
            @for (m of latest(); track m.itemId) {
              <li class="flex flex-col gap-1 text-caption">
                <span class="flex items-baseline justify-between gap-3">
                  <bdi class="min-w-0 truncate">{{ m.title }}</bdi>
                  <span class="num flex-none font-medium"
                    >{{ m.percent | lxNumber }}%
                    @if (m.classAverage !== null) {
                      <span class="text-tag font-normal text-muted">{{
                        'performance.class' | transloco: { n: (m.classAverage | lxNumber) }
                      }}</span>
                    }
                  </span>
                </span>
                <span class="h-1.5 overflow-hidden rounded-full bg-row" aria-hidden="true">
                  <span class="block h-full rounded-full bg-ink" [style.width.%]="m.percent"></span>
                </span>
              </li>
            }
          </ul>
        } @else {
          <p class="m-0 text-caption text-muted">{{ 'performance.noMarks' | transloco }}</p>
        }

        @if (d.facts.lost.length) {
          <details class="group rounded-row bg-row">
            <summary
              class="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2.5 text-caption font-medium [&::-webkit-details-marker]:hidden"
            >
              {{ 'performance.lost' | transloco }}
              <app-icon
                name="chevron-down"
                [size]="16"
                class="text-muted transition-transform group-open:rotate-180"
              />
            </summary>
            <div class="flex flex-col gap-2 px-3 pb-3">
              @if (d.facts.topics.length) {
                <span class="num flex flex-wrap gap-1.5">
                  @for (t of d.facts.topics; track t.topic) {
                    <span class="rounded-full bg-card px-2.5 py-0.5 text-tag"
                      ><bdi>{{ t.topic }}</bdi> ·
                      {{
                        'performance.lostOf'
                          | transloco: { lost: (t.lost | lxNumber), points: (t.points | lxNumber) }
                      }}</span
                    >
                  }
                </span>
              }
              <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
                @for (q of d.facts.lost; track $index) {
                  <li class="flex items-start justify-between gap-3 text-caption">
                    <span class="flex min-w-0 flex-col">
                      <bdi class="line-clamp-2 break-words">{{ q.question }}</bdi>
                      <bdi class="truncate text-tag text-muted">{{ q.itemTitle }}</bdi>
                    </span>
                    <span class="num flex-none text-tag text-muted">{{
                      'performance.lostOf'
                        | transloco: { lost: (q.lost | lxNumber), points: (q.points | lxNumber) }
                    }}</span>
                  </li>
                }
              </ul>
            </div>
          </details>
        }
        @if (d.facts.missed.length) {
          <p class="m-0 text-caption">
            <span class="font-medium">{{ 'performance.missed' | transloco }}</span>
            <bdi>{{ d.facts.missed.join(language.lang() === 'ar' ? '، ' : ', ') }}</bdi>
          </p>
        }

        <!-- In words, with AI -->
        @if (d.ai.available || d.summary) {
          <div class="flex flex-col gap-3 border-t border-line pt-4">
            <h3 class="m-0 text-body font-semibold">{{ 'performance.ai.title' | transloco }}</h3>
            @if (d.summary; as s) {
              @for (part of parts(); track part.key) {
                <div class="flex flex-col gap-1">
                  <h4 class="m-0 text-caption font-semibold">
                    {{ 'performance.ai.' + part.key | transloco }}
                  </h4>
                  <ul class="m-0 list-disc ps-5 text-caption marker:text-muted">
                    @for (line of part.lines; track $index) {
                      <li class="mt-1 break-words">
                        <bdi>{{ line }}</bdi>
                      </li>
                    }
                  </ul>
                </div>
              }
              <p class="num m-0 text-tag text-muted">
                {{ 'performance.ai.written' | transloco: { date: (s.writtenAt | lxDate) } }}
                <bdi>{{ s.by }}</bdi>. {{ 'performance.ai.check' | transloco }}
              </p>
              @if (s.outdated) {
                <p class="m-0 text-caption text-accent-text">
                  {{ 'performance.ai.outdated' | transloco }}
                </p>
              }
            }
            @if (error(); as e) {
              <app-alert>{{ e | transloco: { limit: limits.summariesPerMonth } }}</app-alert>
            }
            @if (!d.ai.available) {
              <!-- Kept from when AI was set up: only read. -->
            } @else if (!d.ai.enabled) {
              @if (isOwner()) {
                <p class="m-0 text-caption">{{ 'performance.ai.about' | transloco }}</p>
                <p class="m-0 text-tag text-muted">{{ 'performance.ai.privacy' | transloco }}</p>
                <button
                  appButton
                  type="button"
                  size="sm"
                  class="self-start"
                  [loading]="busy() === 'switch'"
                  (click)="turn(true)"
                >
                  {{ 'performance.ai.turnOn' | transloco }}
                </button>
              } @else {
                <p class="m-0 text-tag text-muted">{{ 'performance.ai.ownerOnly' | transloco }}</p>
              }
            } @else {
              @if (d.facts.marks.length < limits.marks) {
                <p class="m-0 text-caption text-muted">
                  {{ 'performance.ai.tooEarly' | transloco: { n: (limits.marks | lxNumber) } }}
                </p>
              } @else if (!d.summary || d.summary.outdated) {
                <div class="flex flex-wrap items-center gap-3">
                  <button
                    appButton
                    type="button"
                    size="sm"
                    [disabled]="!d.ai.left"
                    [loading]="busy() === 'write'"
                    (click)="write()"
                  >
                    {{ (d.summary ? 'performance.ai.again' : 'performance.ai.write') | transloco }}
                  </button>
                  <span class="num text-tag text-muted" aria-live="polite">{{
                    busy() === 'write'
                      ? ('performance.ai.writing' | transloco)
                      : ('performance.ai.left' | transloco: { n: (d.ai.left | lxNumber) })
                  }}</span>
                </div>
              }
              @if (isOwner()) {
                <button
                  type="button"
                  class="self-start border-0 bg-transparent p-0 text-tag text-muted hover:text-fg hover:underline"
                  [disabled]="!!busy()"
                  (click)="turn(false)"
                >
                  {{ 'performance.ai.turnOff' | transloco }}
                </button>
              }
            }
          </div>
        }
      } @else {
        <app-skeleton-rows [rows]="3" />
      }
    </section>
  `,
})
export class StudentPerformanceCard {
  private readonly api = inject(StudentPageApi);
  protected readonly language = inject(LanguageService);

  readonly studentId = input.required<string>();
  readonly courses = input.required<StudentCourse[]>();
  readonly isOwner = input(false);

  protected readonly limits = PERFORMANCE_LIMITS;
  /** A course given twice shows once. */
  protected readonly options = computed(() => [
    ...new Map(
      this.courses().map(({ grant: { target } }) => [
        target.id,
        { id: target.id, title: target.title },
      ]),
    ).values(),
  ]);
  protected readonly courseId = linkedSignal(() => this.options()[0].id);
  protected readonly data = signal<StudentPerformance | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal<'write' | 'switch' | null>(null);

  /** The newest marks first, six at most: the rest are in the marks list. */
  protected readonly latest = computed(() => (this.data()?.facts.marks ?? []).slice(-6).reverse());
  protected readonly parts = computed(() => {
    const s = this.data()?.summary;
    if (!s) return [];
    return [
      { key: 'well', lines: s.well },
      { key: 'hard', lines: s.hard },
      { key: 'changed', lines: s.changed ? [s.changed] : [] },
      { key: 'actions', lines: s.actions },
    ].filter((p) => p.lines.length);
  });

  constructor() {
    effect(() => {
      const [student, course] = [this.studentId(), this.courseId()];
      untracked(() => {
        this.data.set(null);
        this.error.set(null);
        void this.load(student, course);
      });
    });
  }

  protected async load(student: string, course: string): Promise<void> {
    this.loadError.set(null);
    try {
      const data = await this.api.performance(student, course);
      if (this.shown(student, course)) this.data.set(data);
    } catch (err) {
      if (this.shown(student, course)) this.loadError.set(toApiError(err).messageKey);
    }
  }

  protected async write(): Promise<void> {
    const [student, course] = [this.studentId(), this.courseId()];
    this.busy.set('write');
    this.error.set(null);
    try {
      const data = await this.api.writeSummary(student, course, this.language.lang());
      if (this.shown(student, course)) this.data.set(data);
    } catch (err) {
      if (this.shown(student, course)) this.error.set(toApiError(err).messageKey);
    } finally {
      this.busy.set(null);
    }
  }

  protected async turn(enabled: boolean): Promise<void> {
    this.busy.set('switch');
    this.error.set(null);
    try {
      await this.api.turnSummaries(enabled);
      this.data.update((d) => d && { ...d, ai: { ...d.ai, enabled } });
    } catch (err) {
      this.error.set(toApiError(err).messageKey);
    } finally {
      this.busy.set(null);
    }
  }

  private shown(student: string, course: string): boolean {
    return student === this.studentId() && course === this.courseId();
  }
}
