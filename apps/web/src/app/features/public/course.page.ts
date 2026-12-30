import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  PendingTasks,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { CourseAccess, PublicCourse, RedeemResult } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { Stars } from '../../shared/ui/stars';
import { FaqList } from '../help/faq-list';
import { CourseReviews } from '../reviews/course-reviews';
import { RateCourse } from '../reviews/rate-course';
import { BookCover } from '../books/book-cover';
import { LxAccessPipe, LxMoneyPipe, LxOfferPipe } from '../commerce/price-text';
import { LearnApi } from '../learn/learn.api';
import { GiftLink } from '../gifts/gift-link';
import { PayLink } from '../payments/pay-link';
import { RedeemForm } from '../redeem/redeem-form';
import { PageMeta } from './page-meta';
import { pageLink, PublicApi } from './public.api';
import { itemIcon } from '../learn/item-path';
import { PublicFrame } from './public-frame';
import { nameIn, whatsappWith } from './public-text';

/**
 * A live course's public page, /t/:slug/c/:courseId (M1.4b): what it covers, its units and the
 * lessons that show now, free ones marked. A student opens it with a code from the teacher
 * (M2.2b) or asks on WhatsApp; free lessons open in the lesson page (M1.5a).
 */
@Component({
  selector: 'app-public-course-page',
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
    BookCover,
    LxMoneyPipe,
    LxAccessPipe,
    LxOfferPipe,
    LxDatePipe,
    Button,
    RedeemForm,
    PayLink,
    GiftLink,
    Stars,
    CourseReviews,
    RateCourse,
    FaqList,
  ],
  host: { ngSkipHydration: 'true', class: 'block' },
  template: `
    <app-public-frame>
      @if (loading()) {
        <section class="mt-4 rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="6" />
        </section>
      } @else if (missing()) {
        <section class="mt-10 rounded-card bg-card shadow-card">
          <app-empty-state
            icon="alert"
            [title]="'publicPages.courseMissing' | transloco"
            [body]="'publicPages.courseMissingBody' | transloco"
          >
            <a [routerLink]="['/t', slug()]" class="text-caption font-medium text-fg">{{
              'publicPages.backToTeacher' | transloco
            }}</a>
          </app-empty-state>
        </section>
      } @else if (loadError(); as e) {
        <section class="mt-10 rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load(slug(), courseId())" />
        </section>
      } @else if (course(); as c) {
        <a
          [routerLink]="pageLink(c.teacher)"
          class="mt-2 mb-4 flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
        >
          <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" /><bdi>{{
            c.teacher.name
          }}</bdi>
        </a>
        <div class="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div class="flex flex-col gap-5">
            <!-- What the course is -->
            <section class="flex flex-col gap-3 rounded-card bg-card p-6 shadow-card sm:p-8">
              <span class="flex flex-wrap gap-1.5">
                @if (c.kind === 'REVISION') {
                  <span
                    class="rounded-full bg-ink px-2.5 py-0.5 text-tag font-medium text-on-ink"
                    >{{ 'courses.kind.REVISION' | transloco }}</span
                  >
                }
                <span class="rounded-full bg-row px-2.5 py-0.5 text-tag font-medium">{{
                  name(c.subject)
                }}</span>
                <span class="rounded-full bg-row px-2.5 py-0.5 text-tag font-medium">{{
                  name(c.grade)
                }}</span>
              </span>
              <h1 class="m-0 text-title font-semibold break-words">
                <bdi>{{ c.title }}</bdi>
              </h1>
              <p class="num m-0 text-caption text-muted">
                {{ c.unitCount | lxCount: 'courses.unitCount' }} ·
                {{ c.lessonCount | lxCount: 'courses.lessonCount' }}
                @if (c.freeLessonCount) {
                  ·
                  <span class="font-medium text-positive">{{
                    c.freeLessonCount | lxCount: 'courses.freeLessonCount'
                  }}</span>
                }
              </p>
              @if (c.rating; as rating) {
                <span class="num flex items-center gap-2 text-caption">
                  <app-stars [value]="rating.average" />
                  <strong class="font-semibold">{{ rating.average }}</strong>
                  <span class="text-muted">{{ rating.count | lxCount: 'reviews.count' }}</span>
                </span>
              }
              @if (c.description) {
                <p class="m-0 max-w-3xl text-body whitespace-pre-line">
                  <bdi>{{ c.description }}</bdi>
                </p>
              }
            </section>

            <!-- Content -->
            <section class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card sm:p-8">
              <h2 class="m-0 text-heading font-semibold">{{ 'courses.outline' | transloco }}</h2>
              @if (!c.units.length) {
                <p class="m-0 text-caption text-muted">
                  {{ 'publicPages.noLessonsYet' | transloco }}
                </p>
              }
              <ol class="m-0 flex list-none flex-col gap-3 p-0">
                @for (unit of c.units; track unit.id; let u = $index) {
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
                              [routerLink]="['/t', c.teacher.slug, 'c', c.id, 'e', lesson.id]"
                              class="flex flex-none items-center gap-1 rounded-full px-2.5 py-1 text-tag font-medium no-underline hover:brightness-110"
                              [class]="
                                holding() ? 'bg-ink text-on-ink' : 'bg-positive-soft text-positive'
                              "
                            >
                              <app-icon name="exam" [size]="12" />{{
                                (holding() ? 'exams.take.open' : 'exams.take.openFree') | transloco
                              }}
                            </a>
                          } @else if (
                            lesson.kind === 'ASSIGNMENT' && (holding() || lesson.isFreePreview)
                          ) {
                            <!-- Assignments open on their own page (M3.5a). -->
                            <a
                              [routerLink]="['/t', c.teacher.slug, 'c', c.id, 'h', lesson.id]"
                              class="flex flex-none items-center gap-1 rounded-full px-2.5 py-1 text-tag font-medium no-underline hover:brightness-110"
                              [class]="
                                holding() ? 'bg-ink text-on-ink' : 'bg-positive-soft text-positive'
                              "
                            >
                              <app-icon name="homework" [size]="12" />{{
                                'assignments.take.open' | transloco
                              }}
                            </a>
                          } @else if (
                            lesson.kind === 'LIVE' && (holding() || lesson.isFreePreview)
                          ) {
                            <!-- Live classes open on their own page (M7.1). -->
                            <a
                              [routerLink]="['/t', c.teacher.slug, 'c', c.id, 'live', lesson.id]"
                              class="flex flex-none items-center gap-1 rounded-full px-2.5 py-1 text-tag font-medium no-underline hover:brightness-110"
                              [class]="
                                holding() ? 'bg-ink text-on-ink' : 'bg-positive-soft text-positive'
                              "
                            >
                              <app-icon name="live" [size]="12" />{{
                                (holding() ? 'live.take.open' : 'live.take.openFree') | transloco
                              }}
                            </a>
                          } @else if (holding() && lesson.kind === 'LESSON') {
                            <!-- The student holds the course (M2.1b): every lesson opens. -->
                            <a
                              [routerLink]="['/t', c.teacher.slug, 'c', c.id, 'l', lesson.id]"
                              class="flex flex-none items-center gap-1 rounded-full bg-ink px-2.5 py-1 text-tag font-medium text-on-ink no-underline hover:brightness-110"
                            >
                              <app-icon name="play" [size]="12" />{{
                                'publicPages.watch' | transloco
                              }}
                            </a>
                          } @else if (lesson.isFreePreview) {
                            <!-- Free lessons open for any signed-in student (M1.5a). -->
                            <a
                              [routerLink]="['/t', c.teacher.slug, 'c', c.id, 'l', lesson.id]"
                              class="flex flex-none items-center gap-1 rounded-full bg-positive-soft px-2.5 py-1 text-tag font-medium text-positive no-underline hover:brightness-95"
                            >
                              <app-icon name="play" [size]="12" />{{
                                'publicPages.watchFree' | transloco
                              }}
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

            <!-- Common questions (M10.1), for those who hold the course. -->
            @if (holding()) {
              <app-faq-list
                class="rounded-card bg-card p-6 shadow-card sm:p-8"
                [slug]="c.teacher.slug"
                [where]="faqWhere()"
                heading
              />
            }

            <!-- Ratings (M2.4c): the student's own, then everyone's once there are enough. -->
            @if (signedIn()) {
              <app-rate-course
                [slug]="c.teacher.slug"
                [courseId]="c.id"
                (changed)="refresh(c.teacher.slug, c.id)"
              />
            }
            @if (c.rating; as rating) {
              <app-course-reviews
                [slug]="c.teacher.slug"
                [courseId]="c.id"
                [rating]="rating"
                [first]="c.reviews"
              />
            }
          </div>

          <!-- Teacher and how to join -->
          <aside
            class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card lg:sticky lg:top-6"
          >
            <a
              [routerLink]="pageLink(c.teacher)"
              class="flex items-center gap-3 text-fg no-underline"
            >
              <span
                class="flex size-14 flex-none items-center justify-center overflow-hidden rounded-full bg-row text-heading font-semibold text-muted ring-1 ring-line"
              >
                @if (c.teacher.photoUrl) {
                  <img [src]="c.teacher.photoUrl" alt="" class="size-full object-cover" />
                } @else {
                  {{ c.teacher.name.trim().charAt(0) }}
                }
              </span>
              <span class="flex min-w-0 flex-col">
                <strong class="text-body font-semibold"
                  ><bdi>{{ c.teacher.name }}</bdi></strong
                >
                @if (c.teacher.headline) {
                  <span class="text-caption text-muted"
                    ><bdi>{{ c.teacher.headline }}</bdi></span
                  >
                }
              </span>
            </a>
            @if (holding(); as held) {
              <!-- The signed-in student holds this course (M2.1b). -->
              <div class="flex flex-col gap-2 border-t border-line pt-4">
                <span
                  class="flex items-center gap-1.5 self-start rounded-full bg-positive-soft px-2.5 py-1 text-tag font-medium text-positive"
                >
                  <app-icon name="unlock" [size]="13" />{{ 'publicPages.youHaveIt' | transloco }}
                </span>
                <span class="num text-caption text-muted">
                  @if (held.endsOn) {
                    {{
                      'publicPages.accessUntil' | transloco: { date: (held.endsOn | lxDate: day) }
                    }}
                  } @else {
                    {{ 'pricing.access.FOREVER' | transloco }}
                  }
                </span>
                @if (firstLessonId(); as first) {
                  <a
                    class="lx-pill-link justify-center bg-ink text-on-ink"
                    [routerLink]="['/t', c.teacher.slug, 'c', c.id, 'l', first]"
                  >
                    <app-icon name="play" [size]="16" />{{
                      'publicPages.startWatching' | transloco
                    }}
                  </a>
                }
              </div>
            } @else if (c.price; as price) {
              <div class="flex flex-col gap-0.5 border-t border-line pt-4">
                <strong class="num text-title font-semibold">{{
                  price.pricePiasters | lxMoney
                }}</strong>
                <span class="text-caption text-muted">{{ price.access | lxAccess }}</span>
                @if (c.transfer && price.installments; as offer) {
                  <span class="num text-caption">{{ offer | lxOffer }}</span>
                }
              </div>
            }
            <!-- Paying by transfer, or for more time (M2.3) -->
            <app-pay-link
              [slug]="c.teacher.slug"
              kind="COURSE"
              [targetId]="c.id"
              [price]="c.price"
              [transfer]="c.transfer"
              [held]="holding()"
            />
            <app-gift-link
              [slug]="c.teacher.slug"
              kind="COURSE"
              [targetId]="c.id"
              [price]="c.price"
              [transfer]="c.transfer"
            />
            @if (!holding()) {
              <!-- A code bought from the teacher (M2.2b) -->
              <div class="flex flex-col gap-3 border-t border-line pt-4">
                @if (redeeming()) {
                  <app-redeem-form (redeemed)="redeemed($event)" />
                } @else {
                  <!-- A link, so it also works on the server's page before the app starts. -->
                  <a
                    appButton
                    [variant]="c.transfer && c.price ? 'outline' : 'accent'"
                    href="/redeem"
                    (click)="openCodeBox($event)"
                  >
                    <app-icon name="ticket" [size]="16" />{{ 'redeem.have' | transloco }}
                  </a>
                }
              </div>
            }
            @if (c.teacher.whatsapp && !holding()) {
              <div class="flex flex-col gap-2 border-t border-line pt-4">
                <a
                  class="lx-pill-link justify-center bg-ink text-on-ink"
                  [href]="chatLink()"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <app-icon name="chat" [size]="16" />{{ 'publicPages.askTeacher' | transloco }}
                </a>
                <span class="text-caption text-muted">{{
                  'publicPages.askTeacherHint' | transloco
                }}</span>
              </div>
            }
            <!-- The course's book (M1.6b) -->
            @if (c.books.length) {
              <div class="flex flex-col gap-2 border-t border-line pt-4">
                <h2 class="m-0 text-body font-semibold">
                  {{
                    (c.books.length === 1 ? 'publicPages.courseBook' : 'publicPages.courseBooks')
                      | transloco
                  }}
                </h2>
                @for (b of c.books; track b.id) {
                  <a
                    [routerLink]="['/t', c.teacher.slug, 'b', b.id]"
                    class="flex items-center gap-3 rounded-row bg-row p-2.5 text-fg no-underline hover:brightness-95"
                  >
                    <app-book-cover class="w-12 flex-none" [url]="b.coverUrl" [title]="''" />
                    <span class="flex min-w-0 flex-col gap-0.5">
                      <strong class="line-clamp-2 text-caption font-semibold"
                        ><bdi>{{ b.title }}</bdi></strong
                      >
                      @if (b.samplePages) {
                        <span class="text-tag font-medium text-positive">{{
                          'publicPages.freeSample' | transloco
                        }}</span>
                      }
                    </span>
                  </a>
                }
              </div>
            }
          </aside>
        </div>
      }
    </app-public-frame>
  `,
})
export class PublicCoursePage {
  private readonly api = inject(PublicApi);
  protected readonly pageLink = pageLink;
  private readonly meta = inject(PageMeta);
  private readonly tasks = inject(PendingTasks);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  /** Route parameters. */
  readonly slug = input.required<string>();
  readonly courseId = input.required<string>();

  private readonly auth = inject(AuthService);
  private readonly learn = inject(LearnApi);
  private readonly router = inject(Router);

  protected readonly course = signal<PublicCourse | null>(null);
  /** What the signed-in student holds for this course (M2.1b); fetched in the browser only. */
  protected readonly icon = itemIcon;
  protected readonly liveWhen = { dateStyle: 'full', timeStyle: 'short' } as const;
  protected readonly faqWhere = computed(() => ({ courseId: this.courseId() }));
  protected readonly holding = signal<CourseAccess | null>(null);
  protected readonly day = { dateStyle: 'medium', timeZone: 'UTC' } as const;
  protected readonly firstLessonId = computed(
    () =>
      this.course()
        ?.units.flatMap((u) => u.lessons)
        .find((l) => l.kind === 'LESSON')?.id ?? null,
  );
  /** In the browser only: the server renders for everyone. */
  protected readonly signedIn = computed(() => this.auth.status() === 'authenticated');
  /** The code box is open. */
  protected readonly redeeming = signal(false);
  protected readonly loading = signal(true);
  protected readonly missing = signal(false);
  protected readonly loadError = signal<string | null>(null);

  protected readonly chatLink = computed(() => {
    const c = this.course();
    this.language.lang();
    return c?.teacher.whatsapp
      ? whatsappWith(
          c.teacher.whatsapp,
          this.transloco.translate('publicPages.joinHello', { title: c.title }),
        )
      : '';
  });

  constructor() {
    effect(() => {
      const [slug, id] = [this.slug(), this.courseId()];
      untracked(() => this.load(slug, id));
    });
    // Signed in: ask what the student holds. Not on the server, which renders for everyone.
    effect(() => {
      const course = this.course();
      if (!course || this.auth.status() !== 'authenticated') {
        this.holding.set(null);
        return;
      }
      untracked(() => void this.loadHolding(course.teacher.slug, course.id));
    });
  }

  protected name(n: { ar: string; en: string }): string {
    return nameIn(n, this.language.lang());
  }

  private async loadHolding(slug: string, courseId: string): Promise<void> {
    try {
      this.holding.set(await this.learn.courseAccess(slug, courseId));
    } catch {
      // Not knowing only means the page shows the course as for anyone.
      this.holding.set(null);
    }
  }

  /** The average may have changed: read again without the loading state. */
  protected async refresh(slug: string, id: string): Promise<void> {
    try {
      const c = await this.api.course(slug, id);
      if (id === this.courseId()) this.course.set(c);
    } catch {
      // The page keeps what it shows.
    }
  }

  protected openCodeBox(event: Event): void {
    event.preventDefault();
    this.redeeming.set(true);
  }

  /** A code may be for something else: then the page of what it opened is shown. */
  protected redeemed({ target, teacher }: RedeemResult): void {
    this.redeeming.set(false);
    if (target.kind === 'COURSE' && target.id === this.courseId()) {
      void this.loadHolding(teacher.slug, target.id);
    } else if (target.kind === 'BUNDLE') {
      // A gift may open several things at once (M8.4).
      void this.router.navigate(['/learn/library']);
    } else {
      const part = target.kind === 'COURSE' ? 'c' : 'b';
      void this.router.navigate(['/t', teacher.slug, part, target.id]);
    }
  }

  protected load(slug: string, id: string): void {
    this.tasks.run(async () => {
      this.loading.set(true);
      this.missing.set(false);
      this.loadError.set(null);
      try {
        const c = await this.api.course(slug, id);
        this.course.set(c);
        this.meta.set({
          title: `${c.title} · ${c.teacher.name}`,
          description: c.description ?? `${this.name(c.subject)} · ${this.name(c.grade)}`,
          image: c.teacher.photoUrl,
        });
      } catch (e) {
        const error = toApiError(e);
        // A bad address part (400) is as missing as an unknown course.
        if (error.status === 404 || error.status === 400) {
          this.missing.set(true);
          this.meta.notFound(this.transloco.translate('publicPages.courseMissing'));
        } else {
          this.loadError.set(error.messageKey);
        }
      } finally {
        this.loading.set(false);
      }
    });
  }
}
