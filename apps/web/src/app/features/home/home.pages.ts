import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ContinueItem, CourseSummary, LibraryItem } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { CoursesApi } from '../courses/courses.api';
import { LearnApi } from '../learn/learn.api';
import { LibraryCard } from '../library/library-card';

/** Courses and books shown on the student home; the rest are a tap away. */
const HELD_ON_HOME = 6;

/**
 * Workspace console home. Round 6 cards (engagement, weekly bars, follow-up, ...) arrive with the
 * features that produce their data (D71); today it shows the real workspace and plan state.
 */
@Component({
  selector: 'app-workspace-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    LxCountPipe,
    Button,
    Icon,
    EmptyState,
    SkeletonRows,
  ],
  template: `
    @if (access(); as a) {
      <div class="flex flex-col gap-5">
        <div class="flex flex-wrap items-center gap-x-7 gap-y-3">
          <h1 class="m-0 text-title font-semibold">{{ 'home.title' | transloco }}</h1>

          <div class="flex items-center gap-2.5">
            <span
              class="flex size-10 items-center justify-center rounded-full"
              [class]="
                planTone() === 'warn' ? 'bg-accent text-on-accent' : 'bg-card text-fg shadow-card'
              "
            >
              <app-icon name="shield" [size]="17" />
            </span>
            <span class="flex flex-col leading-tight">
              <span class="text-heading font-semibold">{{
                'home.subscription.' + a.subscription.state | transloco
              }}</span>
              @if (a.subscription.endsAt) {
                <span class="num text-caption text-muted">{{
                  'home.until' | transloco: { date: (a.subscription.endsAt | lxDate) }
                }}</span>
              }
            </span>
          </div>

          <div class="flex items-center gap-2.5">
            <span class="flex size-10 items-center justify-center rounded-full bg-card shadow-card">
              <app-icon name="user" [size]="17" />
            </span>
            <span class="flex flex-col leading-tight">
              <span class="text-heading font-semibold">{{
                (a.workspace.isOwner ? 'home.owner' : 'home.staff') | transloco
              }}</span>
              <span class="text-caption text-muted">{{ 'home.role' | transloco }}</span>
            </span>
          </div>
        </div>

        @if (canViewCourses) {
          <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <h2 class="m-0 text-heading font-semibold">
                {{ 'home.coursesTitle' | transloco }}
              </h2>
              @if (courses()?.length) {
                <a routerLink="courses" class="text-caption font-medium text-fg">{{
                  'home.allCourses' | transloco
                }}</a>
              }
            </div>
            @if (courses() === null) {
              <app-skeleton-rows [rows]="2" />
            } @else if (courses()!.length) {
              <ul class="m-0 flex list-none flex-col gap-2 p-0">
                @for (course of courses(); track course.id) {
                  <li>
                    <a
                      [routerLink]="['courses', course.id]"
                      class="flex items-center gap-3 rounded-row bg-row px-3.5 py-3 text-fg no-underline transition-colors duration-150 hover:bg-track"
                    >
                      <span
                        class="flex size-9 flex-none items-center justify-center rounded-full bg-card"
                      >
                        <app-icon name="layers" [size]="16" />
                      </span>
                      <span class="flex min-w-0 flex-1 flex-col">
                        <span class="truncate font-medium"
                          ><bdi>{{ course.title }}</bdi></span
                        >
                        <span class="num text-caption text-muted">
                          {{ course.unitCount | lxCount: 'courses.unitCount' }} ·
                          {{ course.lessonCount | lxCount: 'courses.lessonCount' }}
                        </span>
                      </span>
                      <span class="num hidden text-tag text-muted sm:inline">{{
                        'courses.updated' | transloco: { date: (course.updatedAt | lxDate) }
                      }}</span>
                    </a>
                  </li>
                }
              </ul>
            } @else {
              <app-empty-state
                icon="layers"
                [title]="'courses.emptyTitle' | transloco"
                [body]="'courses.emptyBody' | transloco"
              >
                @if (canCreateCourses) {
                  <a appButton variant="accent" routerLink="courses/new" class="mt-2">
                    <app-icon name="plus" [size]="18" />{{ 'courses.first' | transloco }}
                  </a>
                }
              </app-empty-state>
            }
          </section>
        }

        <section class="rounded-card bg-card shadow-card">
          <app-empty-state
            icon="chart"
            [title]="'home.workspaceEmptyTitle' | transloco"
            [body]="'home.workspaceEmptyBody' | transloco"
          />
        </section>
      </div>
    }
  `,
})
export class WorkspaceHomePage implements OnInit {
  private readonly workspace = inject(WorkspaceContext);
  private readonly coursesApi = inject(CoursesApi);
  protected readonly access = this.workspace.access;
  protected readonly canViewCourses = this.workspace.can('content.course.view');
  protected readonly canCreateCourses = this.workspace.can('content.course.create');
  /** The three most recent courses; null while loading. */
  protected readonly courses = signal<CourseSummary[] | null>(null);

  ngOnInit(): void {
    if (!this.canViewCourses) return;
    this.coursesApi.list(null, 3).then(
      (page) => this.courses.set(page.items),
      () => this.courses.set([]),
    );
  }
  /** Red only when the plan needs attention (R1). */
  protected readonly planTone = computed(() => {
    const state = this.access()?.subscription.state;
    return state === 'GRACE' || state === 'EXPIRED' || state === 'NONE' ? 'warn' : 'normal';
  });
}

/**
 * Student home (M1.5b): "continue where you stopped" from the lessons watched; course cards with
 * enrolment arrive in M2 (D71).
 */
@Component({
  selector: 'app-student-home',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    RouterLink,
    Button,
    EmptyState,
    ErrorState,
    SkeletonRows,
    Icon,
    LibraryCard,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <h1 class="m-0 text-title font-semibold">{{ 'home.title' | transloco }}</h1>
      @if (items() === null) {
        <section class="rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="3" />
        </section>
      } @else if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else {
        @if (items()!.length) {
          <section class="flex flex-col gap-4">
            <h2 class="m-0 text-heading font-semibold">{{ 'home.continue' | transloco }}</h2>
            <ul class="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
              @for (item of items(); track item.course.id) {
                <li class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
                  <span class="text-caption text-muted"
                    ><bdi>{{ item.teacher.name }}</bdi> · <bdi>{{ item.course.title }}</bdi></span
                  >
                  <strong class="text-body font-semibold"
                    ><bdi>{{ item.lesson.title }}</bdi></strong
                  >
                  <div class="flex items-center gap-3">
                    <span class="h-1.5 flex-1 overflow-hidden rounded-full bg-row">
                      <span
                        class="block h-full rounded-full bg-positive"
                        [style.width.%]="item.lesson.percent"
                      ></span>
                    </span>
                    <span class="num text-tag text-muted">{{ item.lesson.percent }}%</span>
                  </div>
                  <div class="mt-auto flex items-center justify-between gap-3">
                    <span class="num text-tag text-muted">{{
                      'home.lessonsDone' | transloco: { done: item.done, total: item.total }
                    }}</span>
                    <a
                      class="lx-pill-link bg-ink text-on-ink"
                      [routerLink]="[
                        '/t',
                        item.teacher.slug,
                        'c',
                        item.course.id,
                        'l',
                        item.lesson.id,
                      ]"
                    >
                      <app-icon name="play" [size]="14" />{{
                        (item.lesson.percent ? 'home.resume' : 'home.start') | transloco
                      }}
                    </a>
                  </div>
                </li>
              }
            </ul>
          </section>
        }
        @if (more().length) {
          <section class="flex flex-col gap-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <h2 class="m-0 text-heading font-semibold">{{ 'home.held' | transloco }}</h2>
              <a routerLink="library" class="text-caption font-medium text-fg">{{
                'home.allHeld' | transloco
              }}</a>
            </div>
            <ul class="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
              @for (item of more(); track item.id) {
                <li><app-library-card [item]="item" /></li>
              }
            </ul>
          </section>
        }
        @if (!items()!.length && !more().length) {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="book"
              [title]="(held().length ? 'home.endedTitle' : 'home.studentEmptyTitle') | transloco"
              [body]="(held().length ? 'home.endedBody' : 'home.studentEmptyBody') | transloco"
            >
              @if (held().length) {
                <a appButton variant="outline" routerLink="library" class="mt-2">{{
                  'library.title' | transloco
                }}</a>
              }
              <a appButton variant="accent" routerLink="redeem" class="mt-2">
                <app-icon name="ticket" [size]="18" />{{ 'redeem.have' | transloco }}
              </a>
            </app-empty-state>
          </section>
        }
      }
    </div>
  `,
})
export class StudentHomePage implements OnInit {
  private readonly learn = inject(LearnApi);
  /** Null while loading. */
  protected readonly items = signal<ContinueItem[] | null>(null);
  /** Everything held or ended (M2.4a). */
  protected readonly held = signal<LibraryItem[]>([]);
  /** Held now and not already shown above. */
  protected readonly more = computed(() => {
    const above = new Set(this.items()?.map((i) => i.course.id));
    return this.held()
      .filter((i) => i.state !== 'ENDED' && !above.has(i.id))
      .slice(0, HELD_ON_HOME);
  });
  protected readonly loadError = signal<string | null>(null);

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.items.set(null);
    this.loadError.set(null);
    try {
      const [items, held] = await Promise.all([
        this.learn.continueWatching(),
        this.learn.library(),
      ]);
      this.held.set(held);
      this.items.set(items);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
      this.items.set([]);
    }
  }
}
