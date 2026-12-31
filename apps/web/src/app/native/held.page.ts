import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CourseAccess, PublicBook, PublicCourse } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../core/api/api-error';
import { LxDatePipe } from '../core/i18n/format.pipes';
import { LanguageService } from '../core/i18n/language.service';
import { BookCover } from '../features/books/book-cover';
import { FaqList } from '../features/help/faq-list';
import { LearnApi } from '../features/learn/learn.api';
import { CourseOutline } from '../features/public/course-outline';
import { PublicApi } from '../features/public/public.api';
import { PublicFrame } from '../features/public/public-frame';
import { nameIn } from '../features/public/public-text';
import { RateCourse } from '../features/reviews/rate-course';
import { Button } from '../shared/ui/button';
import { Icon } from '../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../shared/ui/states';

type State = 'loading' | 'open' | 'notHeld' | 'missing' | 'failed';

/**
 * A course or a book the student holds, in the phone app (M11.1), at the addresses of their public
 * pages on the website: what is in it, with no price and no way to buy (D124 rule 3). One they do
 * not hold says only that.
 */
@Component({
  selector: 'app-held-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    BookCover,
    FaqList,
    CourseOutline,
    PublicFrame,
    RateCourse,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <app-public-frame>
      <a
        routerLink="/learn/library"
        class="mt-2 mb-4 flex w-fit items-center gap-1.5 text-caption text-muted no-underline"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'library.title' | transloco
        }}
      </a>
      @switch (state()) {
        @case ('loading') {
          <section class="rounded-card bg-card p-6 shadow-card">
            <app-skeleton-rows [rows]="6" />
          </section>
        }
        @case ('failed') {
          <section class="rounded-card bg-card shadow-card">
            <app-error-state [messageKey]="error()" (retry)="load()" />
          </section>
        }
        @case ('open') {
          <div class="flex flex-col gap-5">
            <section class="flex gap-4 rounded-card bg-card p-6 shadow-card">
              @if (book(); as b) {
                <app-book-cover
                  class="w-24 flex-none self-start"
                  [url]="b.coverUrl"
                  [title]="b.title"
                />
              }
              <div class="flex min-w-0 flex-1 flex-col gap-2">
                @if (about(); as a) {
                  <span class="text-caption text-muted"
                    ><bdi>{{ a.teacher.name }}</bdi> · {{ name(a.subject) }} ·
                    {{ name(a.grade) }}</span
                  >
                  <h1 class="m-0 text-kpi font-semibold break-words">
                    <bdi>{{ a.title }}</bdi>
                  </h1>
                }
                <span class="num text-caption text-muted">
                  @if (held()?.endsOn; as endsOn) {
                    {{ 'library.until' | transloco: { date: (endsOn | lxDate: day) } }}
                  } @else {
                    {{ 'library.forever' | transloco }}
                  }
                </span>
                @if (about()?.description; as text) {
                  <p class="m-0 text-body whitespace-pre-line">
                    <bdi>{{ text }}</bdi>
                  </p>
                }
                @if (book(); as b) {
                  <a
                    appButton
                    variant="ink"
                    class="mt-2 self-start"
                    [routerLink]="['/t', b.teacher.slug, 'b', b.id, 'read']"
                  >
                    <app-icon name="book" [size]="16" />{{ 'reader.read' | transloco }}
                  </a>
                }
              </div>
            </section>
            @if (course(); as c) {
              <app-course-outline [course]="c" [holding]="true" />
              <app-faq-list
                class="rounded-card bg-card p-6 shadow-card"
                [slug]="c.teacher.slug"
                [where]="faqWhere()"
                heading
              />
              <app-rate-course [slug]="c.teacher.slug" [courseId]="c.id" />
            }
          </div>
        }
        @default {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              [icon]="state() === 'notHeld' ? 'lock' : 'alert'"
              [title]="(state() === 'notHeld' ? 'app.notHeld' : 'app.gone') | transloco"
              [body]="(state() === 'notHeld' ? 'app.notHeldBody' : 'app.goneBody') | transloco"
            />
          </section>
        }
      }
    </app-public-frame>
  `,
})
export class HeldPage {
  private readonly api = inject(PublicApi);
  private readonly learn = inject(LearnApi);
  private readonly language = inject(LanguageService);

  /** Route parameters: one of the two ids. */
  readonly slug = input.required<string>();
  readonly courseId = input<string>();
  readonly bookId = input<string>();

  protected readonly state = signal<State>('loading');
  protected readonly error = signal('');
  protected readonly held = signal<CourseAccess | null>(null);
  protected readonly course = signal<PublicCourse | null>(null);
  protected readonly book = signal<PublicBook | null>(null);
  protected readonly about = computed(() => this.course() ?? this.book());
  protected readonly faqWhere = computed(() => ({ courseId: this.courseId() ?? '' }));
  protected readonly day = { dateStyle: 'medium', timeZone: 'UTC' } as const;

  constructor() {
    effect(() => {
      this.slug();
      this.courseId();
      this.bookId();
      untracked(() => void this.load());
    });
  }

  protected name(n: { ar: string; en: string }): string {
    return nameIn(n, this.language.lang());
  }

  protected async load(): Promise<void> {
    const [slug, courseId, bookId] = [this.slug(), this.courseId(), this.bookId() ?? ''];
    const current = () =>
      slug === this.slug() && courseId === this.courseId() && bookId === (this.bookId() ?? '');
    this.state.set('loading');
    try {
      const [held, course, book] = await Promise.all([
        courseId ? this.learn.courseAccess(slug, courseId) : this.learn.bookAccess(slug, bookId),
        courseId ? this.api.course(slug, courseId) : null,
        courseId ? null : this.api.book(slug, bookId),
      ]);
      if (!current()) return;
      this.held.set(held);
      this.course.set(course);
      this.book.set(book);
      this.state.set(held ? 'open' : 'notHeld');
    } catch (e) {
      if (!current()) return;
      const error = toApiError(e);
      this.error.set(error.messageKey);
      this.state.set(error.status === 404 || error.status === 400 ? 'missing' : 'failed');
    }
  }
}
