import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { Icon } from '../../shared/ui/icon';
import { CourseForm } from '../courses/course-form';
import type { CourseFields } from '../courses/courses.api';
import { BooksApi } from './books.api';

/** Creates a book, then opens it to add the PDF and the cover. */
@Component({
  selector: 'app-book-new-page',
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
            'books.title' | transloco
          }}
        </a>
        <h1 class="m-0 text-title font-semibold">{{ 'books.newTitle' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'books.newBody' | transloco }}</p>
      </div>
      <section class="rounded-card bg-card p-5 shadow-card">
        <app-course-form
          [showKind]="false"
          labels="books"
          [submitLabel]="'books.create' | transloco"
          [save]="create"
        />
      </section>
    </div>
  `,
})
export class BookNewPage {
  private readonly api = inject(BooksApi);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly create = async (fields: CourseFields): Promise<void> => {
    const book = await this.api.create({
      title: fields.title,
      gradeLevelId: fields.gradeLevelId,
      subjectId: fields.subjectId,
      description: fields.description,
    });
    await this.router.navigate(['..', book.id], { relativeTo: this.route, replaceUrl: true });
  };
}
