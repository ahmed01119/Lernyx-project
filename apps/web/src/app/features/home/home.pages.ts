import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type {
  ComingUpItem,
  ContinueItem,
  CourseSummary,
  LibraryItem,
  WorkspaceDashboard,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { NATIVE_APP } from '../../core/native/native-app';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { CoursesApi } from '../courses/courses.api';
import { LearnApi } from '../learn/learn.api';
import { LibraryCard } from '../library/library-card';
import { ComingUp } from './coming-up';
import { TeacherDirectorySection } from './teacher-directory';
import { MyGroupsSection } from './my-groups';
import { DashboardApi } from './dashboard.api';
import {
  DashDeadlines,
  DashEngagement,
  DashMoney,
  DashStudents,
  WorkToday,
} from './dashboard-parts';

/** Courses and books shown on the student home; the rest are a tap away. */
const HELD_ON_HOME = 6;

/**
 * Workspace console home: the plan, the member's work waiting today, the figures their
 * permissions allow (M4.5b-1, D95) and the latest courses. Every card has real data behind it
 * (D71); with none of them, an empty state says what comes.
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
    ErrorState,
    SkeletonRows,
    WorkToday,
    DashStudents,
    DashEngagement,
    DashMoney,
    DashDeadlines,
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

        @if (dashError()) {
          <section class="rounded-card bg-card shadow-card">
            <app-error-state [messageKey]="dashError()!" (retry)="loadDashboard()" />
          </section>
        } @else if (dash(); as d) {
          @if (d.work) {
            <app-work-today [items]="d.work" />
          }
          @if (d.students || d.engagement || d.money) {
            <div class="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
              @if (d.students) {
                <app-dash-students [data]="d.students" class="md:col-span-2 xl:col-span-1" />
              }
              @if (d.engagement) {
                <app-dash-engagement [data]="d.engagement" />
              }
              @if (d.money) {
                <app-dash-money [data]="d.money" />
              }
            </div>
          }
          @if (d.deadlines) {
            <app-dash-deadlines [items]="d.deadlines" [linked]="canViewCourses" />
          }
        } @else {
          <section class="rounded-card bg-card p-5 shadow-card">
            <app-skeleton-rows [rows]="3" />
          </section>
        }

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

        @if (empty()) {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="chart"
              [title]="'home.workspaceEmptyTitle' | transloco"
              [body]="'home.workspaceEmptyBody' | transloco"
            />
          </section>
        }
      </div>
    }
  `,
})
export class WorkspaceHomePage implements OnInit {
  private readonly workspace = inject(WorkspaceContext);
  private readonly coursesApi = inject(CoursesApi);
  private readonly dashboardApi = inject(DashboardApi);
  protected readonly access = this.workspace.access;
  /** The console's figures and work; null while loading. */
  protected readonly dash = signal<WorkspaceDashboard | null>(null);
  protected readonly dashError = signal<string | null>(null);
  /** Nothing to show yet: no card the member may see, and no courses. */
  protected readonly empty = computed(() => {
    const d = this.dash();
    if (!d || this.courses()?.length) return false;
    return !d.work && !d.students && !d.engagement && !d.money && !d.deadlines;
  });
  protected readonly canViewCourses = this.workspace.can('content.course.view');
  protected readonly canCreateCourses = this.workspace.can('content.course.create');
  /** The three most recent courses; null while loading. */
  protected readonly courses = signal<CourseSummary[] | null>(null);

  ngOnInit(): void {
    void this.loadDashboard();
    if (!this.canViewCourses) return;
    this.coursesApi.list(null, 3).then(
      (page) => this.courses.set(page.items),
      () => this.courses.set([]),
    );
  }
  protected async loadDashboard(): Promise<void> {
    this.dashError.set(null);
    try {
      this.dash.set(await this.dashboardApi.get());
    } catch (e) {
      this.dashError.set(toApiError(e).messageKey);
    }
  }

  /** Red only when the plan needs attention (R1). */
  protected readonly planTone = computed(() => {
    const state = this.access()?.subscription.state;
    return state === 'GRACE' || state === 'EXPIRED' || state === 'NONE' ? 'warn' : 'normal';
  });
}

/**
 * Student home (M1.5b): what is coming up in the next days (M4.5b-2), "continue where you
 * stopped" from the lessons watched, the center groups they are in (M5.5a), the courses and books
 * held (M2.4a), and the teachers on the platform (D102).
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
    ComingUp,
    TeacherDirectorySection,
    MyGroupsSection,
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
        @if (comingUp().length) {
          <app-coming-up [items]="comingUp()" />
        }
        <app-my-groups />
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
              [title]="emptyText().title | transloco"
              [body]="emptyText().body | transloco"
            >
              @if (held().length) {
                <a appButton variant="outline" routerLink="library" class="mt-2">{{
                  'library.title' | transloco
                }}</a>
              }
              @if (!native) {
                <a appButton variant="accent" routerLink="redeem" class="mt-2">
                  <app-icon name="ticket" [size]="18" />{{ 'redeem.have' | transloco }}
                </a>
              }
            </app-empty-state>
          </section>
        }
        @if (!native) {
          <app-teacher-directory />
        }
      }
    </div>
  `,
})
export class StudentHomePage implements OnInit {
  private readonly learn = inject(LearnApi);
  /** The phone app sells nothing and leads to nothing sold (D124). */
  protected readonly native = inject(NATIVE_APP);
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
  /** Nothing is open: never was, or no longer is. */
  protected readonly emptyText = computed(() => {
    if (this.held().length) {
      return { title: 'home.endedTitle', body: this.native ? 'app.endedBody' : 'home.endedBody' };
    }
    return this.native
      ? { title: 'library.emptyTitle', body: 'app.libraryEmpty' }
      : { title: 'home.studentEmptyTitle', body: 'home.studentEmptyBody' };
  });
  protected readonly loadError = signal<string | null>(null);
  /** What needs the student soon; the card hides when empty or when it cannot load. */
  protected readonly comingUp = signal<ComingUpItem[]>([]);

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.items.set(null);
    this.loadError.set(null);
    try {
      const [items, held, coming] = await Promise.all([
        this.learn.continueWatching(),
        this.learn.library(),
        this.learn.comingUp().catch(() => [] as ComingUpItem[]),
      ]);
      this.held.set(held);
      this.comingUp.set(coming);
      this.items.set(items);
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
      this.items.set([]);
    }
  }
}
