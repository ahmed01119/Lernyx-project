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
import { RouterLink } from '@angular/router';
import { type PublicTeacher, SOCIAL_NETWORKS } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { Stars } from '../../shared/ui/stars';
import { BookCover } from '../books/book-cover';
import { LxMoneyPipe } from '../commerce/price-text';
import { PageMeta } from './page-meta';
import { PublicApi } from './public.api';
import { PublicFrame } from './public-frame';
import { nameIn, whatsappWith } from './public-text';

/**
 * A teacher's public page, /t/:slug (M1.4b): photo, name, line, subjects and grades, how to reach
 * them, and their live courses. Rendered on the server for link previews and search; redrawn in
 * the visitor's language in the browser.
 */
@Component({
  selector: 'app-teacher-page',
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
    Stars,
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
      } @else if (teacher(); as t) {
        <!-- Who the teacher is -->
        <section class="mt-4 flex flex-col gap-6 rounded-card bg-card p-6 shadow-card sm:p-8">
          <div
            class="flex flex-col items-center gap-5 text-center sm:flex-row sm:items-start sm:text-start"
          >
            <span
              class="flex size-28 flex-none items-center justify-center overflow-hidden rounded-full bg-row text-display font-semibold text-muted ring-1 ring-line"
            >
              @if (t.photoUrl) {
                <img [src]="t.photoUrl" [alt]="t.name" class="size-full object-cover" />
              } @else {
                {{ t.name.trim().charAt(0) }}
              }
            </span>
            <div class="flex min-w-0 flex-1 flex-col gap-2 sm:pt-2">
              <h1 class="m-0 text-title font-semibold break-words">
                <bdi>{{ t.name }}</bdi>
              </h1>
              @if (t.headline) {
                <p class="m-0 text-body text-muted">
                  <bdi>{{ t.headline }}</bdi>
                </p>
              }
              @if (t.subjects.length || t.grades.length) {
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
              }
            </div>
          </div>

          @if (t.bio) {
            <p class="m-0 max-w-3xl text-body whitespace-pre-line">
              <bdi>{{ t.bio }}</bdi>
            </p>
          }

          @if (t.whatsapp || links().length) {
            <div class="flex flex-wrap items-center gap-2 border-t border-line pt-5">
              @if (t.whatsapp) {
                <a
                  class="lx-pill-link bg-ink text-on-ink"
                  [href]="chatLink()"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <app-icon name="chat" [size]="16" />{{ 'publicPages.whatsapp' | transloco }}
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
                  <app-icon name="external-link" [size]="14" class="text-muted rtl:-scale-x-100" />
                </a>
              }
            </div>
          }
        </section>

        <!-- Courses -->
        <section
          class="mt-8 flex flex-col gap-4"
          [attr.aria-label]="'publicPages.courses' | transloco"
        >
          <div class="flex items-baseline justify-between gap-3">
            <h2 class="m-0 text-heading font-semibold">{{ 'publicPages.courses' | transloco }}</h2>
            @if (t.courses.length) {
              <span class="num text-caption text-muted">{{
                t.courses.length | lxCount: 'publicPages.courseCount'
              }}</span>
            }
          </div>
          @if (!t.courses.length) {
            <div class="rounded-card bg-card shadow-card">
              <app-empty-state
                icon="layers"
                [title]="'publicPages.noCourses' | transloco"
                [body]="'publicPages.noCoursesBody' | transloco"
              />
            </div>
          } @else {
            <ul class="m-0 grid list-none gap-4 p-0 sm:grid-cols-2 lg:grid-cols-3">
              @for (c of t.courses; track c.id) {
                <li>
                  <a
                    [routerLink]="['c', c.id]"
                    class="flex h-full flex-col gap-3 rounded-card bg-card p-5 text-fg no-underline shadow-card transition-transform duration-150 hover:-translate-y-0.5"
                  >
                    <span class="flex flex-wrap gap-1.5">
                      @if (c.kind === 'REVISION') {
                        <span
                          class="rounded-full bg-ink px-2.5 py-0.5 text-tag font-medium text-on-ink"
                          >{{ 'courses.kind.REVISION' | transloco }}</span
                        >
                      }
                      @if (c.freeLessonCount) {
                        <span
                          class="num rounded-full bg-positive-soft px-2.5 py-0.5 text-tag font-medium text-positive"
                          >{{ c.freeLessonCount | lxCount: 'courses.freeLessonCount' }}</span
                        >
                      }
                    </span>
                    <strong class="text-body font-semibold break-words"
                      ><bdi>{{ c.title }}</bdi></strong
                    >
                    <span class="text-caption text-muted"
                      >{{ name(c.grade) }} · {{ name(c.subject) }}</span
                    >
                    @if (c.rating; as rating) {
                      <span class="num flex items-center gap-1.5 text-caption">
                        <app-stars [value]="rating.average" [size]="14" />
                        <strong class="font-semibold">{{ rating.average }}</strong>
                        <span class="text-muted">({{ rating.count }})</span>
                      </span>
                    }
                    <span class="mt-auto flex flex-wrap items-baseline justify-between gap-2">
                      <span class="num text-caption text-muted">
                        {{ c.unitCount | lxCount: 'courses.unitCount' }} ·
                        {{ c.lessonCount | lxCount: 'courses.lessonCount' }}
                      </span>
                      @if (c.price) {
                        <strong class="num text-body font-semibold">{{
                          c.price.pricePiasters | lxMoney
                        }}</strong>
                      }
                    </span>
                  </a>
                </li>
              }
            </ul>
          }
        </section>

        <!-- Books (M1.6b): shown only when the teacher has published some. -->
        @if (t.books.length) {
          <section
            class="mt-8 flex flex-col gap-4"
            [attr.aria-label]="'publicPages.books' | transloco"
          >
            <div class="flex items-baseline justify-between gap-3">
              <h2 class="m-0 text-heading font-semibold">{{ 'publicPages.books' | transloco }}</h2>
              <span class="num text-caption text-muted">{{
                t.books.length | lxCount: 'publicPages.bookCount'
              }}</span>
            </div>
            <ul class="m-0 grid list-none grid-cols-2 gap-4 p-0 sm:grid-cols-3 lg:grid-cols-5">
              @for (b of t.books; track b.id) {
                <li>
                  <a
                    [routerLink]="['b', b.id]"
                    class="flex h-full flex-col gap-2.5 rounded-card bg-card p-3 text-fg no-underline shadow-card transition-transform duration-150 hover:-translate-y-0.5"
                  >
                    <app-book-cover [url]="b.coverUrl" [title]="b.title" />
                    <span class="flex flex-wrap gap-1">
                      @if (b.samplePages) {
                        <span
                          class="rounded-full bg-positive-soft px-2 py-0.5 text-tag font-medium text-positive"
                          >{{ 'publicPages.freeSample' | transloco }}</span
                        >
                      }
                      @if (b.alsoPrinted) {
                        <span
                          class="rounded-full bg-accent-soft px-2 py-0.5 text-tag font-medium text-accent-text"
                          >{{ 'publicPages.printed' | transloco }}</span
                        >
                      }
                    </span>
                    <strong class="line-clamp-2 text-caption font-semibold break-words"
                      ><bdi>{{ b.title }}</bdi></strong
                    >
                    <span class="text-tag text-muted"
                      >{{ name(b.grade) }} · {{ name(b.subject) }}</span
                    >
                    @if (b.price) {
                      <strong class="num mt-auto text-caption font-semibold">{{
                        b.price.pricePiasters | lxMoney
                      }}</strong>
                    }
                  </a>
                </li>
              }
            </ul>
          </section>
        }
      }
    </app-public-frame>
  `,
})
export class TeacherPage {
  private readonly api = inject(PublicApi);
  private readonly meta = inject(PageMeta);
  private readonly tasks = inject(PendingTasks);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  /** Route parameter. */
  readonly slug = input.required<string>();

  protected readonly teacher = signal<PublicTeacher | null>(null);
  protected readonly loading = signal(true);
  protected readonly missing = signal(false);
  protected readonly loadError = signal<string | null>(null);

  protected readonly links = computed(() => {
    const t = this.teacher();
    return t
      ? SOCIAL_NETWORKS.flatMap((network) =>
          t.links[network] ? [{ network, url: t.links[network] }] : [],
        )
      : [];
  });
  protected readonly chatLink = computed(() => {
    const t = this.teacher();
    this.language.lang();
    return t?.whatsapp
      ? whatsappWith(t.whatsapp, this.transloco.translate('publicPages.whatsappHello'))
      : '';
  });

  constructor() {
    effect(() => {
      const slug = this.slug();
      untracked(() => this.load(slug));
    });
  }

  protected name(n: { ar: string; en: string }): string {
    return nameIn(n, this.language.lang());
  }

  protected load(slug: string): void {
    // The server waits for this before sending the page.
    this.tasks.run(async () => {
      this.loading.set(true);
      this.missing.set(false);
      this.loadError.set(null);
      try {
        const t = await this.api.teacher(slug);
        this.teacher.set(t);
        this.meta.set({
          title: t.name,
          description:
            t.headline ??
            t.bio ??
            this.transloco.translate('publicPages.metaFallback', { name: t.name }),
          image: t.photoUrl,
        });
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
