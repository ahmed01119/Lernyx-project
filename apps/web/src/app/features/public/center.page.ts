import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  PendingTasks,
  PLATFORM_ID,
  signal,
  untracked,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  type LocalizedName,
  type PublicBranch,
  type PublicCenter,
  type PlaceStatus,
  type PublicGroup,
  SOCIAL_NETWORKS,
} from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { PlatformContext } from '../../core/platform/platform-context';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { GovernoratePipe } from '../centers/governorate.pipe';
import { clockTime, PoundsPipe, weekdayName } from '../centers/schedule-format';
import { GroupBooking } from './group-booking';
import { PageMeta } from './page-meta';
import { PublicBookGrid, PublicBundleGrid, PublicCourseGrid } from './public-cards';
import { PublicApi } from './public.api';
import { PublicFrame } from './public-frame';
import { nameIn, whatsappWith } from './public-text';

/**
 * A center's public page, /c/:slug (M5.4a): who the center is, its branches, the teachers it
 * shows, its listed groups with their weekly times, and its courses and books. With a teacher
 * (/c/:slug/teachers/:teacherId) the same page narrows to that teacher's groups and courses; the
 * visitor stays inside the center. Rendered on the server for search and link previews.
 */
@Component({
  selector: 'app-center-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    PublicFrame,
    PublicCourseGrid,
    PublicBookGrid,
    PublicBundleGrid,
    GovernoratePipe,
    PoundsPipe,
    GroupBooking,
  ],
  host: { ngSkipHydration: 'true', class: 'block' },
  template: `
    <app-public-frame>
      @if (loading()) {
        <section class="mt-4 rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      } @else if (missing()) {
        <section class="mt-10 rounded-card bg-card shadow-card">
          <app-empty-state
            icon="alert"
            [title]="'publicPages.teacherMissing' | transloco"
            [body]="'publicPages.teacherMissingBody' | transloco"
          >
            <a routerLink="/" class="text-caption font-medium text-fg">{{
              'state.goHome' | transloco
            }}</a>
          </app-empty-state>
        </section>
      } @else if (loadError(); as e) {
        <section class="mt-10 rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load(slug())" />
        </section>
      } @else if (center(); as c) {
        @if (teacher(); as t) {
          <!-- One teacher of the center -->
          <a
            [routerLink]="home()"
            class="mt-2 mb-4 flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
            data-back-to-center
          >
            <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" /><bdi>{{
              c.name
            }}</bdi>
          </a>
          <section
            class="flex flex-col items-center gap-5 rounded-card bg-card p-6 text-center shadow-card sm:flex-row sm:items-start sm:p-8 sm:text-start"
            data-center-teacher
          >
            <span
              class="flex size-24 flex-none items-center justify-center rounded-full bg-row text-display font-semibold text-muted ring-1 ring-line"
              aria-hidden="true"
              >{{ t.name.trim().charAt(0) }}</span
            >
            <div class="flex min-w-0 flex-1 flex-col gap-2 sm:pt-2">
              <h1 class="m-0 text-title font-semibold break-words">
                <bdi>{{ t.name }}</bdi>
              </h1>
              <p class="m-0 text-body text-muted">
                {{ 'centerPage.teacherAt' | transloco: { center: c.name } }}
              </p>
              <div class="flex flex-wrap justify-center gap-1.5 sm:justify-start">
                @for (s of t.subjects; track s.ar) {
                  <span
                    class="rounded-full bg-ink px-2.5 py-0.5 text-tag font-medium text-on-ink"
                    >{{ name(s) }}</span
                  >
                }
                @for (g of t.grades; track g.ar) {
                  <span class="rounded-full bg-row px-2.5 py-0.5 text-tag font-medium">{{
                    name(g)
                  }}</span>
                }
              </div>
            </div>
          </section>
        } @else {
          <!-- Who the center is -->
          <section class="mt-4 flex flex-col gap-6 rounded-card bg-card p-6 shadow-card sm:p-8">
            <div
              class="flex flex-col items-center gap-5 text-center sm:flex-row sm:items-start sm:text-start"
            >
              <span
                class="flex size-28 flex-none items-center justify-center overflow-hidden rounded-full bg-row text-display font-semibold text-muted ring-1 ring-line"
              >
                @if (c.photoUrl) {
                  <img [src]="c.photoUrl" [alt]="c.name" class="size-full object-cover" />
                } @else {
                  {{ c.name.trim().charAt(0) }}
                }
              </span>
              <div class="flex min-w-0 flex-1 flex-col gap-2 sm:pt-2">
                <h1 class="m-0 text-title font-semibold break-words">
                  <bdi>{{ c.name }}</bdi>
                </h1>
                @if (c.headline) {
                  <p class="m-0 text-body text-muted">
                    <bdi>{{ c.headline }}</bdi>
                  </p>
                }
                <p
                  class="num m-0 flex flex-wrap justify-center gap-x-3 gap-y-1 text-caption text-muted sm:justify-start"
                >
                  <span>{{ c.branches.length | lxCount: 'centerPage.branchCount' }}</span>
                  <span>{{ c.teachers.length | lxCount: 'centerPage.teacherCount' }}</span>
                  <span>{{ c.groups.length | lxCount: 'centerPage.groupCount' }}</span>
                </p>
                @if (c.subjects.length || c.grades.length) {
                  <div class="flex flex-wrap justify-center gap-1.5 sm:justify-start">
                    @for (s of c.subjects; track s.ar) {
                      <span
                        class="rounded-full bg-ink px-2.5 py-0.5 text-tag font-medium text-on-ink"
                        >{{ name(s) }}</span
                      >
                    }
                    @for (g of c.grades; track g.ar) {
                      <span class="rounded-full bg-row px-2.5 py-0.5 text-tag font-medium">{{
                        name(g)
                      }}</span>
                    }
                  </div>
                }
              </div>
            </div>

            @if (c.bio) {
              <p class="m-0 max-w-3xl text-body whitespace-pre-line">
                <bdi>{{ c.bio }}</bdi>
              </p>
            }

            @if (c.whatsapp || links().length) {
              <div class="flex flex-wrap items-center gap-2 border-t border-line pt-5">
                @if (c.whatsapp) {
                  <a
                    class="lx-pill-link bg-ink text-on-ink"
                    [href]="chatLink()"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <app-icon name="chat" [size]="16" />{{ 'centerPage.whatsapp' | transloco }}
                  </a>
                }
                @for (l of links(); track l.network) {
                  <a
                    class="lx-pill-link border border-line text-fg"
                    [href]="l.url"
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                  >
                    {{ 'publicPage.networks.' + l.network | transloco }}
                    <app-icon
                      name="external-link"
                      [size]="14"
                      class="text-muted rtl:-scale-x-100"
                    />
                  </a>
                }
              </div>
            }
          </section>

          <!-- Branches -->
          @if (c.branches.length) {
            <section
              class="mt-8 flex flex-col gap-4"
              [attr.aria-label]="'centerPage.branches' | transloco"
            >
              <h2 class="m-0 text-heading font-semibold">
                {{ 'centerPage.branches' | transloco }}
              </h2>
              <ul class="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
                @for (b of c.branches; track b.id) {
                  <li class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card" data-branch>
                    <span class="flex items-center gap-2">
                      <span
                        class="flex size-9 flex-none items-center justify-center rounded-full bg-row text-muted"
                        ><app-icon name="building" [size]="18"
                      /></span>
                      <strong class="text-body font-semibold break-words"
                        ><bdi>{{ b.name }}</bdi></strong
                      >
                    </span>
                    <span class="flex items-start gap-1.5 text-caption text-muted">
                      <app-icon name="map-pin" [size]="16" class="mt-0.5 flex-none" />
                      <span>
                        {{ b.governorate | lxGovernorate }}
                        @if (b.area) {
                          · <bdi>{{ b.area }}</bdi>
                        }
                        @if (b.address) {
                          <br /><bdi>{{ b.address }}</bdi>
                        }
                      </span>
                    </span>
                    @if (b.phone || b.mapUrl) {
                      <span class="mt-auto flex flex-wrap gap-2 border-t border-line pt-3">
                        @if (b.phone) {
                          <a
                            class="lx-pill-link border border-line text-fg"
                            [href]="'tel:' + b.phone"
                          >
                            <app-icon name="phone" [size]="14" /><bdi dir="ltr" class="num">{{
                              localPhone(b.phone)
                            }}</bdi>
                          </a>
                        }
                        @if (b.mapUrl) {
                          <a
                            class="lx-pill-link border border-line text-fg"
                            [href]="b.mapUrl"
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                          >
                            <app-icon name="map-pin" [size]="14" />{{
                              'centerPage.map' | transloco
                            }}
                          </a>
                        }
                      </span>
                    }
                  </li>
                }
              </ul>
            </section>
          }

          <!-- Teachers -->
          @if (c.teachers.length) {
            <section
              class="mt-8 flex flex-col gap-4"
              [attr.aria-label]="'centerPage.teachers' | transloco"
            >
              <div class="flex items-baseline justify-between gap-3">
                <h2 class="m-0 text-heading font-semibold">
                  {{ 'centerPage.teachers' | transloco }}
                </h2>
                <span class="num text-caption text-muted">{{
                  c.teachers.length | lxCount: 'centerPage.teacherCount'
                }}</span>
              </div>
              <ul class="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-4">
                @for (t of c.teachers; track t.id) {
                  <li>
                    <a
                      [routerLink]="['/c', c.slug, 'teachers', t.id]"
                      class="flex h-full flex-col gap-3 rounded-card bg-card p-5 text-fg no-underline shadow-card transition-transform duration-150 hover:-translate-y-0.5"
                      data-teacher-card
                    >
                      <span class="flex items-center gap-3">
                        <span
                          class="flex size-11 flex-none items-center justify-center rounded-full bg-row text-heading font-semibold text-muted ring-1 ring-line"
                          aria-hidden="true"
                          >{{ t.name.trim().charAt(0) }}</span
                        >
                        <strong class="min-w-0 text-body font-semibold break-words"
                          ><bdi>{{ t.name }}</bdi></strong
                        >
                      </span>
                      <span class="text-caption text-muted">{{ names(t.subjects) }}</span>
                      <span class="num mt-auto text-tag text-muted">{{
                        groupsOf(t.id) | lxCount: 'centerPage.groupCount'
                      }}</span>
                    </a>
                  </li>
                }
              </ul>
            </section>
          }
        }

        <!-- Groups -->
        <section
          class="mt-8 flex flex-col gap-4"
          [attr.aria-label]="'centerPage.groups' | transloco"
        >
          <div class="flex flex-wrap items-baseline justify-between gap-3">
            <h2 class="m-0 text-heading font-semibold">{{ 'centerPage.groups' | transloco }}</h2>
            <span class="num text-caption text-muted">{{
              shownGroups().length | lxCount: 'centerPage.groupCount'
            }}</span>
          </div>
          @if (scopeGroups().length > 1) {
            <div class="flex flex-wrap gap-2">
              @if (c.branches.length > 1) {
                <select
                  class="lx-input w-auto min-w-36"
                  [attr.aria-label]="'groups.filter.branch' | transloco"
                  [value]="branchId()"
                  (change)="branchId.set($any($event.target).value)"
                  data-filter="branch"
                >
                  <option value="">{{ 'groups.filter.allBranches' | transloco }}</option>
                  @for (b of c.branches; track b.id) {
                    <option [value]="b.id">{{ b.name }}</option>
                  }
                </select>
              }
              @if (groupSubjects().length > 1) {
                <select
                  class="lx-input w-auto min-w-36"
                  [attr.aria-label]="'groups.filter.subject' | transloco"
                  [value]="subject()"
                  (change)="subject.set($any($event.target).value)"
                  data-filter="subject"
                >
                  <option value="">{{ 'groups.filter.allSubjects' | transloco }}</option>
                  @for (s of groupSubjects(); track s.ar) {
                    <option [value]="s.ar">{{ name(s) }}</option>
                  }
                </select>
              }
              @if (groupGrades().length > 1) {
                <select
                  class="lx-input w-auto min-w-36"
                  [attr.aria-label]="'groups.filter.grade' | transloco"
                  [value]="grade()"
                  (change)="grade.set($any($event.target).value)"
                  data-filter="grade"
                >
                  <option value="">{{ 'groups.filter.allGrades' | transloco }}</option>
                  @for (g of groupGrades(); track g.ar) {
                    <option [value]="g.ar">{{ name(g) }}</option>
                  }
                </select>
              }
            </div>
          }
          @if (!shownGroups().length) {
            <div class="rounded-card bg-card shadow-card">
              <app-empty-state
                icon="calendar"
                [title]="'centerPage.noGroups' | transloco"
                [body]="'centerPage.noGroupsBody' | transloco"
              />
            </div>
          } @else {
            <ul class="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
              @for (g of shownGroups(); track g.id) {
                <li class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card" data-group>
                  <span class="flex flex-wrap gap-1.5">
                    <span class="rounded-full bg-row px-2.5 py-0.5 text-tag font-medium">{{
                      'groups.mode.' + g.mode | transloco
                    }}</span>
                    @if (c.branches.length > 1 && branch(g.branchId); as b) {
                      <span class="rounded-full bg-row px-2.5 py-0.5 text-tag font-medium"
                        ><bdi>{{ b.name }}</bdi></span
                      >
                    }
                    @if (places()[g.id]; as p) {
                      <span
                        class="rounded-full px-2.5 py-0.5 text-tag font-medium"
                        [class]="placeTone[p]"
                        [attr.data-places]="p"
                        >{{ 'booking.places.' + p | transloco }}</span
                      >
                    }
                  </span>
                  <strong class="text-body font-semibold break-words"
                    ><bdi>{{ g.name }}</bdi></strong
                  >
                  <span class="text-caption text-muted">
                    @if (!teacher()) {
                      <a
                        [routerLink]="['/c', c.slug, 'teachers', g.teacherId]"
                        class="text-fg no-underline hover:underline"
                        ><bdi>{{ teacherName(g.teacherId) }}</bdi></a
                      >
                      ·
                    }
                    {{ name(g.subject) }} · {{ name(g.grade) }}
                  </span>
                  <ul class="m-0 flex list-none flex-col gap-1.5 border-t border-line p-0 pt-3">
                    @for (s of g.slots; track $index) {
                      <li class="num flex items-center gap-2 text-caption" data-slot>
                        <app-icon name="clock" [size]="14" class="flex-none text-muted" />
                        <span class="min-w-16 font-medium">{{ day(s.weekday) }}</span>
                        <span class="text-muted"
                          ><bdi>{{ clock(s.startMinute) }}</bdi> –
                          <bdi>{{ clock(s.startMinute + s.durationMinutes) }}</bdi></span
                        >
                      </li>
                    }
                  </ul>
                  <span class="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1">
                    @if (g.paymentType === 'FREE_WITH_COURSE') {
                      @if (g.course; as course) {
                        <a
                          [routerLink]="['/t', c.slug, 'c', course.id]"
                          class="text-caption font-semibold text-positive no-underline hover:underline"
                          >{{ 'groups.freeWith' | transloco: { course: course.title } }}</a
                        >
                      } @else {
                        <strong class="text-caption font-semibold text-positive">{{
                          'groups.payment.FREE_WITH_COURSE' | transloco
                        }}</strong>
                      }
                    } @else {
                      <strong class="num text-body font-semibold">{{
                        'groups.priceOf.' + g.paymentType
                          | transloco: { amount: (g.pricePiasters | lxPounds) }
                      }}</strong>
                    }
                    @if (askLink(g); as href) {
                      <a
                        class="lx-pill-link bg-ink text-on-ink"
                        [href]="href"
                        target="_blank"
                        rel="noopener noreferrer"
                        data-ask
                      >
                        <app-icon name="chat" [size]="14" />{{ 'centerPage.ask' | transloco }}
                      </a>
                    }
                  </span>
                  @if (c.acceptsBookings) {
                    <app-group-booking [slug]="c.slug" [groupId]="g.id" [status]="places()[g.id]" />
                  }
                </li>
              }
            </ul>
          }
        </section>

        <!-- Courses and books -->
        @if (shownCourses().length) {
          <section
            class="mt-8 flex flex-col gap-4"
            [attr.aria-label]="'publicPages.courses' | transloco"
          >
            <div class="flex items-baseline justify-between gap-3">
              <h2 class="m-0 text-heading font-semibold">
                {{ 'publicPages.courses' | transloco }}
              </h2>
              <span class="num text-caption text-muted">{{
                shownCourses().length | lxCount: 'publicPages.courseCount'
              }}</span>
            </div>
            <app-public-course-grid [slug]="c.slug" [courses]="shownCourses()" />
          </section>
        }
        <!-- Bundles (M8.2): shown only when there is something to buy together. -->
        @if (!teacher() && c.bundles.length) {
          <section
            class="mt-8 flex flex-col gap-4"
            [attr.aria-label]="'publicPages.bundles' | transloco"
          >
            <h2 class="m-0 text-heading font-semibold">{{ 'publicPages.bundles' | transloco }}</h2>
            <app-public-bundle-grid [slug]="c.slug" [bundles]="c.bundles" />
          </section>
        }

        @if (!teacher() && c.books.length) {
          <section
            class="mt-8 flex flex-col gap-4"
            [attr.aria-label]="'publicPages.books' | transloco"
          >
            <div class="flex items-baseline justify-between gap-3">
              <h2 class="m-0 text-heading font-semibold">{{ 'publicPages.books' | transloco }}</h2>
              <span class="num text-caption text-muted">{{
                c.books.length | lxCount: 'publicPages.bookCount'
              }}</span>
            </div>
            <app-public-book-grid [slug]="c.slug" [books]="c.books" />
          </section>
        }
      }
    </app-public-frame>
  `,
})
export class CenterPage {
  private readonly api = inject(PublicApi);
  private readonly meta = inject(PageMeta);
  private readonly tasks = inject(PendingTasks);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  /** Route parameters. */
  readonly slug = input.required<string>();
  readonly teacherId = input<string>();

  protected readonly center = signal<PublicCenter | null>(null);
  protected readonly loading = signal(true);
  /** How full each listed group is (M5.5d): asked in the browser, never cached. */
  protected readonly places = signal<Record<string, PlaceStatus>>({});
  protected readonly placeTone: Record<PlaceStatus, string> = {
    OPEN: 'bg-positive-soft text-positive',
    FEW: 'bg-accent-soft text-accent',
    FULL: 'bg-row text-muted',
  };
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  protected readonly missing = signal(false);
  protected readonly loadError = signal<string | null>(null);

  protected readonly branchId = signal('');
  protected readonly subject = signal('');
  protected readonly grade = signal('');

  private readonly platform = inject(PlatformContext);
  /** The center's page: the home page on its own platform (M5.4b). */
  protected readonly home = computed(() =>
    this.platform.brand()?.slug === this.center()?.slug ? ['/'] : ['/c', this.slug()],
  );

  protected readonly teacher = computed(() => {
    const id = this.teacherId();
    return id ? (this.center()?.teachers.find((t) => t.id === id) ?? null) : null;
  });
  /** The groups of the page: the center's, or one teacher's. */
  protected readonly scopeGroups = computed(() => {
    const groups = this.center()?.groups ?? [];
    const t = this.teacher();
    return t ? groups.filter((g) => g.teacherId === t.id) : groups;
  });
  protected readonly groupSubjects = computed(() =>
    distinct(this.scopeGroups().map((g) => g.subject)),
  );
  protected readonly groupGrades = computed(() => distinct(this.scopeGroups().map((g) => g.grade)));
  protected readonly shownGroups = computed(() =>
    this.scopeGroups().filter(
      (g) =>
        (!this.branchId() || g.branchId === this.branchId()) &&
        (!this.subject() || g.subject.ar === this.subject()) &&
        (!this.grade() || g.grade.ar === this.grade()),
    ),
  );
  protected readonly shownCourses = computed(() => {
    const courses = this.center()?.courses ?? [];
    const t = this.teacher();
    return t ? courses.filter((c) => c.teacherIds.includes(t.id)) : courses;
  });

  protected readonly links = computed(() => {
    const c = this.center();
    return c
      ? SOCIAL_NETWORKS.flatMap((network) =>
          c.links[network] ? [{ network, url: c.links[network] }] : [],
        )
      : [];
  });
  protected readonly chatLink = computed(() => {
    const c = this.center();
    this.language.lang();
    return c?.whatsapp
      ? whatsappWith(c.whatsapp, this.transloco.translate('centerPage.whatsappHello'))
      : '';
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.meta.structured(null));
    effect(() => {
      const slug = this.slug();
      untracked(() => this.load(slug));
    });
    // A teacher that is not shown (or gone) is "not found", like a missing page.
    effect(() => {
      const c = this.center();
      const id = this.teacherId();
      if (c && id && !this.teacher()) {
        untracked(() => {
          this.missing.set(true);
          this.meta.notFound(this.transloco.translate('publicPages.teacherMissing'));
        });
      } else if (c) {
        untracked(() => this.setMeta(c));
      }
    });
  }

  protected name(n: LocalizedName): string {
    return nameIn(n, this.language.lang());
  }

  protected names(list: LocalizedName[]): string {
    return list.map((n) => this.name(n)).join('، ');
  }

  protected day(weekday: number): string {
    return weekdayName(this.language, weekday);
  }

  protected clock(minute: number): string {
    return clockTime(this.language, minute);
  }

  protected branch(id: string): PublicBranch | undefined {
    return this.center()?.branches.find((b) => b.id === id);
  }

  protected teacherName(id: string): string {
    return this.center()?.teachers.find((t) => t.id === id)?.name ?? '';
  }

  protected groupsOf(teacherId: string): number {
    return this.center()?.groups.filter((g) => g.teacherId === teacherId).length ?? 0;
  }

  /** 01xxxxxxxxx for a stored +20 number. */
  protected localPhone(e164: string): string {
    return e164.startsWith('+20') ? `0${e164.slice(3)}` : e164;
  }

  /** WhatsApp to the group's branch, or to the center when the branch has no number. */
  protected askLink(g: PublicGroup): string | null {
    const number = this.branch(g.branchId)?.phone ?? this.center()?.whatsapp;
    if (!number) return null;
    return whatsappWith(
      number,
      this.transloco.translate('centerPage.groupHello', {
        name: g.name,
        branch: this.branch(g.branchId)?.name ?? '',
      }),
    );
  }

  private setMeta(c: PublicCenter): void {
    const t = this.teacher();
    this.meta.set({
      title: t ? `${t.name} · ${c.name}` : c.name,
      description: t
        ? this.transloco.translate('centerPage.teacherAt', { center: c.name })
        : (c.headline ??
          c.bio ??
          this.transloco.translate('centerPage.metaFallback', { name: c.name })),
      image: c.photoUrl,
    });
    const origin = globalThis.location?.origin ?? '';
    this.meta.structured(
      t
        ? null
        : {
            '@context': 'https://schema.org',
            '@type': 'EducationalOrganization',
            name: c.name,
            url: `${origin}/c/${c.slug}`,
            ...(c.headline ? { description: c.headline } : {}),
            ...(c.photoUrl
              ? { logo: c.photoUrl.startsWith('/') ? origin + c.photoUrl : c.photoUrl }
              : {}),
            location: c.branches.map((b) => ({
              '@type': 'Place',
              name: b.name,
              ...(b.mapUrl ? { hasMap: b.mapUrl } : {}),
              address: {
                '@type': 'PostalAddress',
                addressCountry: 'EG',
                addressRegion: b.governorate,
                ...(b.area ? { addressLocality: b.area } : {}),
                ...(b.address ? { streetAddress: b.address } : {}),
              },
              ...(b.phone ? { telephone: b.phone } : {}),
            })),
          },
    );
  }

  protected load(slug: string): void {
    // The server waits for this before sending the page.
    this.tasks.run(async () => {
      this.loading.set(true);
      this.missing.set(false);
      this.loadError.set(null);
      try {
        this.center.set(await this.api.center(slug));
        if (this.browser) {
          this.api.places(slug).then(
            (p) => this.places.set(p.groups),
            () => this.places.set({}),
          );
        }
      } catch (e) {
        const error = toApiError(e);
        if (error.status === 404 || error.status === 400) {
          this.missing.set(true);
          this.meta.notFound(this.transloco.translate('publicPages.teacherMissing'));
        } else {
          this.loadError.set(error.messageKey);
        }
      } finally {
        this.loading.set(false);
      }
    });
  }
}

function distinct(names: LocalizedName[]): LocalizedName[] {
  const seen = new Set<string>();
  return names.filter((n) => !seen.has(n.ar) && !!seen.add(n.ar));
}
