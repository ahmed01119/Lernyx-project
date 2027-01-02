import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { type AttendanceStatus, type GroupAttendance, ratePercent } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { CAIRO_DATE_TIME } from '../../core/i18n/cairo-time';
import { LxDatePipe } from '../../core/i18n/format.pipes';

/** The colours of a mark, the same wherever marks show (M5.6b, M5.6c). */
export function markTone(status: AttendanceStatus): string {
  switch (status) {
    case 'PRESENT':
      return 'bg-positive-soft text-positive';
    case 'LATE':
      return 'bg-star/15 text-fg';
    case 'ABSENT':
      return 'bg-accent-soft text-accent-text';
    default:
      return 'bg-track text-muted';
  }
}

/**
 * A student's attendance in their center groups (M5.6c), for the parent's pages: each group with
 * its center, how many sessions they came to, and the marks, latest first.
 */
@Component({
  selector: 'app-group-attendance-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe],
  template: `
    <ul class="m-0 flex list-none flex-col gap-2 p-0">
      @for (g of groups(); track g.group.id) {
        <li class="flex flex-col gap-2 rounded-row bg-row px-3.5 py-3" data-group-attendance>
          <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span class="flex min-w-0 flex-col">
              <strong class="font-medium"
                ><bdi>{{ g.group.name }}</bdi></strong
              >
              <span class="text-caption text-muted"
                ><bdi>{{ g.center.name }}</bdi></span
              >
            </span>
            <span class="num text-caption">
              @let p = pct(g.rate);
              @if (p !== null) {
                <strong class="font-semibold">{{
                  'rate.short' | transloco: { percent: p }
                }}</strong>
                ·
              }
              <span class="text-muted">{{ 'rate.of' | transloco: g.rate }}</span>
            </span>
          </div>
          @if (g.marks.length) {
            <ul class="m-0 flex list-none flex-wrap gap-1 p-0">
              @for (m of g.marks; track m.startsAt) {
                <li
                  class="num rounded-full px-2 py-0.5 text-tag font-medium"
                  [class]="tone(m.status)"
                  [attr.data-mark]="m.status"
                >
                  {{ 'roll.status.' + m.status | transloco }} ·
                  {{ m.startsAt | lxDate: dateTime }}
                </li>
              }
            </ul>
          }
        </li>
      }
    </ul>
  `,
})
export class GroupAttendanceList {
  readonly groups = input.required<GroupAttendance[]>();

  protected readonly dateTime = CAIRO_DATE_TIME;
  protected readonly tone = markTone;
  protected readonly pct = ratePercent;
}
