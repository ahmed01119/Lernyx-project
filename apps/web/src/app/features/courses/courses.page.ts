import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CourseSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Taxonomy } from '../../core/taxonomy/taxonomy';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { CoursesApi } from './courses.api';
import { CourseChips } from './course-chips';

/** The workspace's courses (M1.1), newest first, with their size and last change. */
@Component({
  selector: 'app-courses-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    LxCountPipe,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    CourseChips,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="m-0 text-title font-semibold">{{ 'courses.title' | transloco }}</h1>
        @if (canCreate && courses().length) {
          <a appButton variant="accent" routerLink="new">
            <app-icon name="plus" [size]="18" />{{ 'courses.new' | transloco }}
          </a>
        }
      </div>

      @if (loading()) {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="3" />
        </section>
      } @else if (error(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="reload()" />
        </section>
      } @else if (!courses().length) {
        <section class="rounded-card bg-card shadow-card">
          <app-empty-state
            icon="layers"
            [title]="'courses.emptyTitle' | transloco"
            [body]="'courses.emptyBody' | transloco"
          >
            @if (canCreate) {
              <a appButton variant="accent" routerLink="new" class="mt-2">
                <app-icon name="plus" [size]="18" />{{ 'courses.first' | transloco }}
              </a>
            }
          </app-empty-state>
        </section>
      } @else {
        <ul class="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
          @for (course of courses(); track course.id; let i = $index) {
            <li class="lx-rise" [style.--i]="i < 9 ? i : 9">
              <a
                [routerLink]="course.id"
                class="group flex h-full flex-col gap-4 rounded-card bg-card p-5 text-fg no-underline shadow-card transition-transform duration-200 ease-lx hover:-translate-y-0.5"
              >
                <div class="flex flex-col gap-1.5">
                  <app-course-chips [course]="course" />
                  <h2 class="m-0 text-heading font-semibold group-hover:underline">
                    <bdi>{{ course.title }}</bdi>
                  </h2>
                  <p class="m-0 text-caption text-muted">
                    {{ taxonomy.gradeName(course.gradeLevelId) }} ·
                    {{ taxonomy.subjectName(course.subjectId) }}
                  </p>
                  @if (course.teachers.length) {
                    <!-- A center's course (M5.2): who teaches it. -->
                    <p class="m-0 truncate text-caption">
                      <bdi>{{ teacherNames(course.teachers) }}</bdi>
                    </p>
                  }
                </div>
                <div class="mt-auto flex items-center justify-between gap-3">
                  <span class="num text-caption font-medium">
                    {{ course.unitCount | lxCount: 'courses.unitCount' }} ·
                    {{ course.lessonCount | lxCount: 'courses.lessonCount' }}
                  </span>
                  <span class="num text-tag text-muted">{{
                    'courses.updated' | transloco: { date: (course.updatedAt | lxDate) }
                  }}</span>
                </div>
              </a>
            </li>
          }
        </ul>
        @if (nextCursor()) {
          <button
            appButton
            type="button"
            variant="outline"
            class="self-center"
            [loading]="loadingMore()"
            (click)="loadMore()"
          >
            {{ 'courses.more' | transloco }}
          </button>
        }
      }
    </div>
  `,
})
export class CoursesPage implements OnInit {
  private readonly api = inject(CoursesApi);
  protected readonly taxonomy = inject(Taxonomy);
  protected readonly canCreate = inject(WorkspaceContext).can('content.course.create');

  protected readonly courses = signal<CourseSummary[]>([]);
  private readonly language = inject(LanguageService);

  protected teacherNames(teachers: CourseSummary['teachers']): string {
    return teachers.map((t) => t.fullName).join(this.language.lang() === 'ar' ? '، ' : ', ');
  }
  protected readonly nextCursor = signal<string | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadingMore = signal(false);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    void this.reload();
  }

  protected async reload(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [page] = await Promise.all([this.api.list(), this.taxonomy.load()]);
      this.courses.set(page.items);
      this.nextCursor.set(page.nextCursor);
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.loading.set(false);
    }
  }

  protected async loadMore(): Promise<void> {
    this.loadingMore.set(true);
    try {
      const page = await this.api.list(this.nextCursor());
      this.courses.update((list) => [...list, ...page.items]);
      this.nextCursor.set(page.nextCursor);
    } catch {
      // The button stays; the next click retries.
    } finally {
      this.loadingMore.set(false);
    }
  }
}
