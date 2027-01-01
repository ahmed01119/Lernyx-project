import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import type { CourseRating, PublicReviewPage } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Stars } from '../../shared/ui/stars';
import { RatingSpread } from './rating-spread';
import { ReviewsApi } from './reviews.api';

/** A course's ratings for anyone (M2.4c): the average, its spread, and what students wrote. */
@Component({
  selector: 'app-course-reviews',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, Button, Stars, RatingSpread],
  host: { class: 'block' },
  template: `
    <section class="flex flex-col gap-6 rounded-card bg-card p-6 shadow-card sm:p-8">
      <h2 class="m-0 text-heading font-semibold">{{ 'reviews.title' | transloco }}</h2>
      <app-rating-spread [rating]="rating()" />
      @if (items().length) {
        <ul class="m-0 flex list-none flex-col p-0">
          @for (r of items(); track r.id) {
            <li class="flex flex-col gap-2 border-t border-line py-4 last:pb-0">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <strong class="text-body font-semibold"
                  ><bdi>{{ r.name }}</bdi></strong
                >
                <app-stars [value]="r.stars" [size]="15" />
                <time class="num ms-auto text-tag text-muted" [attr.datetime]="r.createdAt">{{
                  r.createdAt | lxDate: day
                }}</time>
              </div>
              <p class="m-0 text-body break-words whitespace-pre-line">
                <bdi>{{ r.comment }}</bdi>
              </p>
              @if (r.reply) {
                <div class="ms-3 flex flex-col gap-1 rounded-row bg-row p-3 sm:ms-6">
                  <span class="text-tag font-medium text-muted">{{
                    'reviews.teacherReply' | transloco
                  }}</span>
                  <p class="m-0 text-caption break-words whitespace-pre-line">
                    <bdi>{{ r.reply }}</bdi>
                  </p>
                </div>
              }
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
            [loading]="loading()"
            (click)="more()"
          >
            {{ 'reviews.more' | transloco }}
          </button>
        }
      }
    </section>
  `,
})
export class CourseReviews {
  private readonly api = inject(ReviewsApi);

  readonly slug = input.required<string>();
  readonly courseId = input.required<string>();
  readonly rating = input.required<CourseRating>();
  /** The first page, which comes with the course. */
  readonly first = input.required<PublicReviewPage>();

  protected readonly day = { dateStyle: 'medium' } as const;
  private readonly page = linkedSignal(() => this.first());
  protected readonly items = computed(() => this.page().data);
  protected readonly next = computed(() => this.page().nextCursor);
  protected readonly loading = signal(false);

  protected async more(): Promise<void> {
    const cursor = this.next();
    if (!cursor || this.loading()) return;
    this.loading.set(true);
    try {
      const page = await this.api.more(this.slug(), this.courseId(), cursor);
      this.page.update((p) => ({ data: [...p.data, ...page.data], nextCursor: page.nextCursor }));
    } catch {
      // The button stays, to try again.
    } finally {
      this.loading.set(false);
    }
  }
}
