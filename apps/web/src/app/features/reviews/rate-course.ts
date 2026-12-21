import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { type MyRating, REVIEW_COMMENT_MAX } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Stars, StarInput } from '../../shared/ui/stars';
import { ReviewsApi } from './reviews.api';

/**
 * The student's own rating on a course page (M2.4c). Shown to those who hold or held the course:
 * how many lessons are left before rating, the form, or what they wrote. Nothing for others.
 */
@Component({
  selector: 'app-rate-course',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxCountPipe, Button, Icon, Stars, StarInput],
  host: { class: 'block empty:hidden', id: 'rate' },
  template: `
    @if (mine(); as m) {
      @if (m.review || (m.held && m.needed)) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-6 shadow-card sm:p-8">
          <h2 class="m-0 text-heading font-semibold">
            {{ (m.review ? 'reviews.yours' : 'reviews.rate') | transloco }}
          </h2>

          @if (editing()) {
            <form class="flex flex-col gap-4" (submit)="$event.preventDefault(); save()">
              <app-star-input [(value)]="stars" (valueChange)="error.set(null)" />
              <div class="flex flex-col gap-1.5">
                <label for="review-comment" class="text-caption font-medium"
                  >{{ 'reviews.comment' | transloco }}
                  <span class="font-normal text-muted">{{ 'common.optional' | transloco }}</span>
                </label>
                <textarea
                  #box
                  id="review-comment"
                  rows="3"
                  class="lx-input min-h-24 py-2.5"
                  [maxLength]="max"
                  [value]="comment()"
                  [placeholder]="'reviews.commentPlaceholder' | transloco"
                  (input)="comment.set(box.value)"
                ></textarea>
                <span class="flex justify-between gap-3 text-tag text-muted">
                  <span>{{ 'reviews.nameHint' | transloco }}</span>
                  <span class="num" dir="ltr">{{ comment().length }} / {{ max }}</span>
                </span>
              </div>
              @if (error(); as e) {
                <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
              }
              <div class="flex flex-wrap gap-2">
                <button appButton type="submit" variant="accent" [loading]="busy()">
                  {{ (m.review ? 'common.save' : 'reviews.send') | transloco }}
                </button>
                @if (m.review) {
                  <button appButton type="button" variant="ghost" (click)="editing.set(false)">
                    {{ 'common.cancel' | transloco }}
                  </button>
                }
              </div>
            </form>
          } @else if (m.review; as r) {
            <app-stars [value]="r.stars" [size]="24" />
            @if (r.comment) {
              <p class="m-0 text-body whitespace-pre-line">
                <bdi>{{ r.comment }}</bdi>
              </p>
            }
            @if (r.hiddenReason) {
              <p class="m-0 rounded-row bg-accent-soft p-3 text-caption text-accent-text">
                {{ 'reviews.hiddenYours' | transloco }} <bdi>{{ r.hiddenReason }}</bdi>
              </p>
            } @else {
              @if (r.reply) {
                <div class="flex flex-col gap-1 rounded-row bg-row p-3">
                  <span class="text-tag font-medium text-muted">{{
                    'reviews.teacherReply' | transloco
                  }}</span>
                  <p class="m-0 text-body whitespace-pre-line">
                    <bdi>{{ r.reply }}</bdi>
                  </p>
                </div>
              }
              @if (error(); as e) {
                <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
              }
              <div class="flex flex-wrap items-center gap-2">
                @if (removing()) {
                  <span class="text-caption">{{ 'reviews.removeConfirm' | transloco }}</span>
                  <button
                    appButton
                    type="button"
                    variant="accent"
                    size="sm"
                    [loading]="busy()"
                    (click)="remove()"
                  >
                    {{ 'reviews.remove' | transloco }}
                  </button>
                  <button
                    appButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    (click)="removing.set(false)"
                  >
                    {{ 'common.cancel' | transloco }}
                  </button>
                } @else {
                  <button appButton type="button" variant="outline" size="sm" (click)="edit()">
                    <app-icon name="pencil" [size]="14" />{{ 'reviews.edit' | transloco }}
                  </button>
                  <button
                    appButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    (click)="removing.set(true)"
                  >
                    <app-icon name="trash" [size]="14" />{{ 'reviews.remove' | transloco }}
                  </button>
                }
              </div>
            }
          } @else {
            <!-- Not enough lessons yet. -->
            <p class="num m-0 text-caption text-muted">
              {{ m.needed - m.done | lxCount: 'reviews.lessonsLeft' }}
            </p>
          }
        </section>
      }
    }
  `,
})
export class RateCourse {
  private readonly api = inject(ReviewsApi);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly slug = input.required<string>();
  readonly courseId = input.required<string>();
  /** Saved or removed: the page's average may have changed. */
  readonly changed = output();

  protected readonly max = REVIEW_COMMENT_MAX;
  protected readonly mine = signal<MyRating | null>(null);
  protected readonly editing = signal(false);
  protected readonly removing = signal(false);
  protected readonly stars = signal(0);
  protected readonly comment = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      const [slug, id] = [this.slug(), this.courseId()];
      untracked(() => void this.load(slug, id));
    });
  }

  private async load(slug: string, id: string): Promise<void> {
    try {
      const mine = await this.api.mine(slug, id);
      if (slug !== this.slug() || id !== this.courseId()) return;
      this.show(mine);
      // Came from "rate the course" on another page: the card is only here now.
      if (location.hash === '#rate') {
        afterNextRender(() => this.host.nativeElement.scrollIntoView({ block: 'center' }), {
          injector: this.injector,
        });
      }
    } catch {
      // Without an answer the page simply has no rating card.
      this.mine.set(null);
    }
  }

  private show(mine: MyRating): void {
    this.mine.set(mine);
    this.removing.set(false);
    this.error.set(null);
    this.editing.set(!mine.review && mine.held && mine.needed > 0 && mine.done >= mine.needed);
  }

  protected edit(): void {
    const review = this.mine()?.review;
    this.stars.set(review?.stars ?? 0);
    this.comment.set(review?.comment ?? '');
    this.error.set(null);
    this.editing.set(true);
  }

  protected async save(): Promise<void> {
    if (!this.stars()) {
      this.error.set('reviews.pickStars');
      return;
    }
    await this.run(async () => {
      const input = { stars: this.stars(), comment: this.comment() };
      this.show(await this.api.save(this.slug(), this.courseId(), input));
    });
  }

  protected async remove(): Promise<void> {
    await this.run(async () => {
      await this.api.remove(this.slug(), this.courseId());
      this.stars.set(0);
      this.comment.set('');
      this.show(await this.api.mine(this.slug(), this.courseId()));
    });
  }

  private async run(work: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
      this.changed.emit();
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
