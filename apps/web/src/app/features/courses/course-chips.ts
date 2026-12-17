import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { CourseSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';

/** Status and kind of a course as small tags. A draft is neutral; red stays for actions (R1). */
@Component({
  selector: 'app-course-chips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'flex flex-wrap items-center gap-1.5' },
  template: `
    <span
      class="rounded-full px-2.5 py-0.5 text-tag font-medium"
      [class]="
        course().status === 'PUBLISHED' ? 'bg-positive-soft text-positive' : 'bg-row text-muted'
      "
    >
      {{ 'courses.status.' + course().status | transloco }}
    </span>
    @if (course().kind === 'REVISION') {
      <span class="rounded-full bg-ink px-2.5 py-0.5 text-tag font-medium text-on-ink">
        {{ 'courses.kind.REVISION' | transloco }}
      </span>
    }
  `,
})
export class CourseChips {
  readonly course = input.required<Pick<CourseSummary, 'status' | 'kind'>>();
}
