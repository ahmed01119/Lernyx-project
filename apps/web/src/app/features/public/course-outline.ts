import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PublicCourse } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Icon } from '../../shared/ui/icon';
import { itemIcon } from '../learn/item-path';

/**
 * A course's units and what shows in them now: on its public page, and in the phone app. Items open
 * for whoever holds the course; free ones for any signed-in student.
 */
@Component({
  selector: 'app-course-outline',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, LxDatePipe, Icon],
  host: { class: 'block' },
  template: `
    <section class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card sm:p-8">
      <h2 class="m-0 text-heading font-semibold">{{ 'courses.outline' | transloco }}</h2>
      @if (!course().units.length) {
        <p class="m-0 text-caption text-muted">
          {{ 'publicPages.noLessonsYet' | transloco }}
        </p>
      }
      <ol class="m-0 flex list-none flex-col gap-3 p-0">
        @for (unit of course().units; track unit.id; let u = $index) {
          <li class="flex flex-col gap-2 rounded-row bg-row p-3">
            <div class="flex items-center gap-2">
              <span
                class="num flex-none rounded-full bg-ink px-2.5 py-0.5 text-tag font-medium text-on-ink"
              >
                {{ 'courses.unitN' | transloco: { n: u + 1 } }}
              </span>
              <h3 class="m-0 min-w-0 flex-1 text-body font-semibold">
                <bdi>{{ unit.title }}</bdi>
              </h3>
            </div>
            <ol class="m-0 flex list-none flex-col gap-1.5 p-0">
              @for (lesson of unit.lessons; track lesson.id; let l = $index) {
                <li class="flex items-center gap-2 rounded-row bg-card px-3 py-2.5">
                  @if (lesson.kind !== 'LESSON') {
                    <span class="flex w-9 flex-none text-muted"
                      ><app-icon [name]="icon(lesson.kind)" [size]="18"
                    /></span>
                  } @else {
                    <span class="num w-9 flex-none text-caption text-muted"
                      >{{ u + 1 }}.{{ l + 1 }}</span
                    >
                  }
                  <span class="min-w-0 flex-1 text-body"
                    ><bdi>{{ lesson.title }}</bdi>
                    @if (lesson.startsAt) {
                      <span class="num block text-tag text-muted">{{
                        lesson.startsAt | lxDate: liveWhen
                      }}</span>
                    }
                  </span>
                  @if (lesson.kind === 'EXAM' && (holding() || lesson.isFreePreview)) {
                    <!-- Exams open on their own page (M3.2). -->
                    <a
                      [routerLink]="['/t', course().teacher.slug, 'c', course().id, 'e', lesson.id]"
                      class="flex flex-none items-center gap-1 rounded-full px-2.5 py-1 text-tag font-medium no-underline hover:brightness-110"
                      [class]="holding() ? 'bg-ink text-on-ink' : 'bg-positive-soft text-positive'"
                    >
                      <app-icon name="exam" [size]="12" />{{
                        (holding() ? 'exams.take.open' : 'exams.take.openFree') | transloco
                      }}
                    </a>
                  } @else if (lesson.kind === 'ASSIGNMENT' && (holding() || lesson.isFreePreview)) {
                    <!-- Assignments open on their own page (M3.5a). -->
                    <a
                      [routerLink]="['/t', course().teacher.slug, 'c', course().id, 'h', lesson.id]"
                      class="flex flex-none items-center gap-1 rounded-full px-2.5 py-1 text-tag font-medium no-underline hover:brightness-110"
                      [class]="holding() ? 'bg-ink text-on-ink' : 'bg-positive-soft text-positive'"
                    >
                      <app-icon name="homework" [size]="12" />{{
                        'assignments.take.open' | transloco
                      }}
                    </a>
                  } @else if (lesson.kind === 'LIVE' && (holding() || lesson.isFreePreview)) {
                    <!-- Live classes open on their own page (M7.1). -->
                    <a
                      [routerLink]="[
                        '/t',
                        course().teacher.slug,
                        'c',
                        course().id,
                        'live',
                        lesson.id,
                      ]"
                      class="flex flex-none items-center gap-1 rounded-full px-2.5 py-1 text-tag font-medium no-underline hover:brightness-110"
                      [class]="holding() ? 'bg-ink text-on-ink' : 'bg-positive-soft text-positive'"
                    >
                      <app-icon name="live" [size]="12" />{{
                        (holding() ? 'live.take.open' : 'live.take.openFree') | transloco
                      }}
                    </a>
                  } @else if (holding() && lesson.kind === 'LESSON') {
                    <!-- The student holds the course (M2.1b): every lesson opens. -->
                    <a
                      [routerLink]="['/t', course().teacher.slug, 'c', course().id, 'l', lesson.id]"
                      class="flex flex-none items-center gap-1 rounded-full bg-ink px-2.5 py-1 text-tag font-medium text-on-ink no-underline hover:brightness-110"
                    >
                      <app-icon name="play" [size]="12" />{{ 'publicPages.watch' | transloco }}
                    </a>
                  } @else if (lesson.isFreePreview) {
                    <!-- Free lessons open for any signed-in student (M1.5a). -->
                    <a
                      [routerLink]="['/t', course().teacher.slug, 'c', course().id, 'l', lesson.id]"
                      class="flex flex-none items-center gap-1 rounded-full bg-positive-soft px-2.5 py-1 text-tag font-medium text-positive no-underline hover:brightness-95"
                    >
                      <app-icon name="play" [size]="12" />{{ 'publicPages.watchFree' | transloco }}
                    </a>
                  } @else {
                    <app-icon
                      name="lock"
                      [size]="15"
                      class="text-muted"
                      [attr.aria-label]="'publicPages.locked' | transloco"
                    />
                  }
                </li>
              }
            </ol>
          </li>
        }
      </ol>
    </section>
  `,
})
export class CourseOutline {
  readonly course = input.required<PublicCourse>();
  readonly holding = input(false);
  protected readonly icon = itemIcon;
  protected readonly liveWhen = { dateStyle: 'full', timeStyle: 'short' } as const;
}
