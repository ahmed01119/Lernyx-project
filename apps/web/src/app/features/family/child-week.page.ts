import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ChildWeek } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe, LxNumberPipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { ChildMarks } from './child-marks';
import { GroupAttendanceList } from '../centers/group-attendance-list';
import { FamilyApi } from './family.api';

/**
 * A child's week, /family/:id/week/:from (M6.2): watching per teacher, what was sent with its
 * marks, and what was missed. Weeks run Saturday to Friday.
 */
@Component({
  selector: 'app-child-week-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    GroupAttendanceList,
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    LxNumberPipe,
    Button,
    EmptyState,
    ErrorState,
    SkeletonRows,
    ChildMarks,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <a [routerLink]="['/family', id()]" class="self-start text-caption font-medium text-muted">{{
        'family.week.back' | transloco
      }}</a>
      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load(id(), from())" />
        </section>
      } @else if (week(); as w) {
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex min-w-0 flex-col gap-0.5">
            <h1 class="m-0 text-title font-semibold break-words">
              {{ 'family.week.title' | transloco }} <bdi>{{ w.child.name }}</bdi>
            </h1>
            <span class="num text-caption text-muted">{{
              'family.week.range'
                | transloco: { from: (w.from | lxDate: day), to: (w.to | lxDate: day) }
            }}</span>
          </div>
          <nav class="flex gap-2" [attr.aria-label]="'family.week.weeks' | transloco">
            @if (w.previous) {
              <a
                appButton
                size="sm"
                variant="outline"
                [routerLink]="['/family', id(), 'week', w.previous]"
                >{{ 'family.week.previous' | transloco }}</a
              >
            }
            @if (w.next) {
              <a
                appButton
                size="sm"
                variant="outline"
                [routerLink]="['/family', id(), 'week', w.next]"
                >{{ 'family.week.next' | transloco }}</a
              >
            }
          </nav>
        </div>

        @if (w.missed.length) {
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">{{ 'family.week.missed' | transloco }}</h2>
            <ul class="m-0 grid list-none gap-2 p-0 md:grid-cols-2">
              @for (m of w.missed; track m.id) {
                <li class="flex flex-col rounded-row bg-row px-3.5 py-3">
                  <span class="truncate font-medium"
                    ><bdi>{{ m.title }}</bdi></span
                  >
                  <span class="truncate text-caption text-muted"
                    ><bdi>{{ m.course.title }}</bdi> · <bdi>{{ m.teacher.name }}</bdi></span
                  >
                  <span class="num text-caption font-medium text-accent-text"
                    >{{ 'family.week.ended.' + m.kind | transloco }} {{ m.at | lxDate }}</span
                  >
                </li>
              }
            </ul>
          </section>
        }

        @if (w.teachers.length) {
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">{{ 'family.week.watching' | transloco }}</h2>
            <ul class="m-0 grid list-none gap-2 p-0 md:grid-cols-2">
              @for (t of w.teachers; track t.slug) {
                <li class="flex flex-col rounded-row bg-row px-3.5 py-3">
                  <span class="truncate font-medium"
                    ><bdi>{{ t.name }}</bdi></span
                  >
                  <span class="num text-caption text-muted"
                    >{{ 'family.week.minutes' | transloco: { n: (t.watchedMinutes | lxNumber) } }}
                    ·
                    {{
                      'family.week.finished' | transloco: { n: (t.lessonsFinished | lxNumber) }
                    }}</span
                  >
                </li>
              }
            </ul>
          </section>
        }

        @if (w.attendance.length) {
          <section
            class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card"
            data-child-attendance
          >
            <h2 class="m-0 text-heading font-semibold">
              {{ 'family.week.attendance' | transloco }}
            </h2>
            <app-group-attendance-list [groups]="w.attendance" />
          </section>
        }

        @if (w.marks.length) {
          <section class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
            <h2 class="m-0 text-heading font-semibold">{{ 'family.week.sent' | transloco }}</h2>
            <app-child-marks [marks]="w.marks" />
          </section>
        }

        @if (quiet()) {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="calendar"
              [title]="'family.week.quiet' | transloco"
              [body]="'family.week.quietBody' | transloco"
            />
          </section>
        }
      } @else {
        <section class="rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }
    </div>
  `,
})
export class ChildWeekPage {
  private readonly api = inject(FamilyApi);

  readonly id = input.required<string>();
  /** The week's Saturday, YYYY-MM-DD. */
  readonly from = input.required<string>();
  protected readonly week = signal<ChildWeek | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly quiet = computed(() => {
    const w = this.week();
    return !!w && !w.teachers.length && !w.marks.length && !w.missed.length && !w.attendance.length;
  });
  protected readonly day = { dateStyle: 'medium', timeZone: 'UTC' } as const;

  constructor() {
    effect(() => void this.load(this.id(), this.from()));
  }

  protected async load(id: string, from: string): Promise<void> {
    const current = () => id === this.id() && from === this.from();
    this.loadError.set(null);
    this.week.set(null);
    try {
      const week = await this.api.week(id, from);
      if (current()) this.week.set(week);
    } catch (e) {
      if (current()) this.loadError.set(toApiError(e).messageKey);
    }
  }
}
