import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { Icon } from '../../shared/ui/icon';
import { CourseForm } from './course-form';
import { CoursesApi, type CourseFields } from './courses.api';

/** Creates a course, then opens its outline to add units and lessons. */
@Component({
  selector: 'app-course-new-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, Icon, CourseForm],
  template: `
    <div class="mx-auto flex max-w-[720px] flex-col gap-5">
      <div class="flex flex-col gap-2">
        <a
          routerLink=".."
          class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
        >
          <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
            'courses.title' | transloco
          }}
        </a>
        <h1 class="m-0 text-title font-semibold">{{ 'courses.newTitle' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'courses.newBody' | transloco }}</p>
      </div>
      <section class="rounded-card bg-card p-5 shadow-card">
        <app-course-form [submitLabel]="'courses.create' | transloco" [save]="create" />
      </section>
    </div>
  `,
})
export class CourseNewPage {
  private readonly api = inject(CoursesApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly create = async (fields: CourseFields): Promise<void> => {
    const course = await this.api.create(fields);
    await this.router.navigate(['..', course.id], { relativeTo: this.route, replaceUrl: true });
  };
}
