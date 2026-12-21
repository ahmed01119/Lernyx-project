import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RATING_MIN_SHOWN, type TeamReview, type TeamReviewSummary } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { Button } from '../../shared/ui/button';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { RatingSpread } from './rating-spread';
import { ReviewsApi } from './reviews.api';
import { TeamReviewCard } from './team-review';

/** The teacher's course ratings (M2.4c), /w/:slug/reviews: all of them, to answer or report. */
@Component({
  selector: 'app-reviews-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxCountPipe,
    Button,
    EmptyState,
    ErrorState,
    SkeletonRows,
    RatingSpread,
    TeamReviewCard,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'reviews.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'reviews.subtitle' | transloco }}</p>
      </div>

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (summary(); as s) {
        @if (s.rating || items()?.length) {
          @if (s.rating; as rating) {
            <section class="flex flex-col gap-3 rounded-card bg-card p-6 shadow-card">
              <app-rating-spread [rating]="rating" />
              @if (few(s); as n) {
                <p class="num m-0 text-caption text-muted">
                  {{ n | lxCount: 'reviews.notShownYet' }}
                </p>
              }
            </section>
          }

          <div class="flex flex-wrap items-center gap-3">
            <label class="flex items-center gap-2 text-caption text-muted">
              {{ 'reviews.byCourse' | transloco }}
              <select
                class="lx-input h-9 max-w-60"
                (change)="filter({ courseId: $any($event.target).value })"
              >
                <option value="">{{ 'reviews.all' | transloco }}</option>
                @for (c of s.courses; track c.id) {
                  <option [value]="c.id" [selected]="c.id === courseId()">
                    {{ c.title }} ({{ c.average }})
                  </option>
                }
              </select>
            </label>
            <label class="flex items-center gap-2 text-caption text-muted">
              {{ 'reviews.byStars' | transloco }}
              <select class="lx-input h-9" (change)="filter({ stars: +$any($event.target).value })">
                <option value="0">{{ 'reviews.all' | transloco }}</option>
                @for (n of [5, 4, 3, 2, 1]; track n) {
                  <option [value]="n" [selected]="n === stars()">
                    {{ n | lxCount: 'reviews.starCount' }}
                  </option>
                }
              </select>
            </label>
          </div>

          @if (items(); as list) {
            <ul class="m-0 flex list-none flex-col gap-3 p-0">
              @for (r of list; track r.id) {
                <li>
                  <app-team-review [review]="r" (changed)="replace($event)" (stale)="load()" />
                </li>
              } @empty {
                <li class="rounded-card bg-card shadow-card">
                  <app-empty-state icon="star" [title]="'reviews.noMatch' | transloco" />
                </li>
              }
            </ul>
            @if (next()) {
              <button
                appButton
                type="button"
                variant="outline"
                size="sm"
                class="self-center"
                [loading]="loadingMore()"
                (click)="more()"
              >
                {{ 'reviews.more' | transloco }}
              </button>
            }
          } @else {
            <section class="rounded-card bg-card p-5 shadow-card">
              <app-skeleton-rows [rows]="4" />
            </section>
          }
        } @else {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="star"
              [title]="'reviews.emptyTitle' | transloco"
              [body]="'reviews.emptyBody' | transloco"
            />
          </section>
        }
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="5" />
        </section>
      }
    </div>
  `,
})
export class ReviewsPage {
  private readonly api = inject(ReviewsApi);

  protected readonly summary = signal<TeamReviewSummary | null>(null);
  protected readonly items = signal<TeamReview[] | null>(null);
  protected readonly next = signal<string | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly loadingMore = signal(false);
  protected readonly courseId = signal('');
  protected readonly stars = signal(0);
  /** Answers to an older filter are dropped. */
  private asked = 0;

  constructor() {
    void this.load();
  }

  /** Courses whose rating students do not see yet. */
  protected few(s: TeamReviewSummary): number {
    return s.courses.filter((c) => c.count < RATING_MIN_SHOWN).length;
  }

  protected async load(): Promise<void> {
    const mine = ++this.asked;
    this.loadError.set(null);
    this.items.set(null);
    try {
      const [summary, page] = await Promise.all([this.api.summary(), this.page()]);
      if (mine !== this.asked) return;
      this.summary.set(summary);
      this.items.set(page.data);
      this.next.set(page.nextCursor);
    } catch (e) {
      if (mine === this.asked) this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected filter(by: { courseId?: string; stars?: number }): void {
    if (by.courseId !== undefined) this.courseId.set(by.courseId);
    if (by.stars !== undefined) this.stars.set(by.stars);
    void this.load();
  }

  protected async more(): Promise<void> {
    const cursor = this.next();
    if (!cursor) return;
    const mine = this.asked;
    this.loadingMore.set(true);
    try {
      const page = await this.page(cursor);
      if (mine !== this.asked) return;
      this.items.update((list) => [...(list ?? []), ...page.data]);
      this.next.set(page.nextCursor);
    } catch {
      // The button stays, to try again.
    } finally {
      this.loadingMore.set(false);
    }
  }

  protected replace(review: TeamReview): void {
    this.items.update((list) => list?.map((r) => (r.id === review.id ? review : r)) ?? null);
  }

  private page(cursor?: string) {
    return this.api.list({
      courseId: this.courseId() || undefined,
      stars: this.stars() || undefined,
      cursor,
    });
  }
}
