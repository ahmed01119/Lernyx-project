import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { courseState, type CourseState, type CourseSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';

/**
 * State and kind of a course as small tags. A draft is neutral; red stays for actions (R1). A
 * published course whose time has not come shows as scheduled (M1.3).
 */
@Component({
  selector: 'app-course-chips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  host: { class: 'flex flex-wrap items-center gap-1.5' },
  template: `
    <span class="rounded-full px-2.5 py-0.5 text-tag font-medium" [class]="tone[state()]">
      {{ 'courses.status.' + state() | transloco }}
    </span>
    @if (course().kind === 'REVISION') {
      <span class="rounded-full bg-ink px-2.5 py-0.5 text-tag font-medium text-on-ink">
        {{ 'courses.kind.REVISION' | transloco }}
      </span>
    }
  `,
})
export class CourseChips {
  readonly course = input.required<Pick<CourseSummary, 'status' | 'kind' | 'publishAt'>>();

  protected readonly tone: Record<CourseState, string> = {
    DRAFT: 'bg-row text-muted',
    SCHEDULED: 'bg-accent-soft text-accent-text',
    PUBLISHED: 'bg-positive-soft text-positive',
    ARCHIVED: 'bg-row text-muted',
  };

  protected state(): CourseState {
    return courseState(this.course());
  }
}
