import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  REVIEW_REPLY_MAX,
  REVIEW_REPORT_NOTE_MAX,
  REVIEW_REPORT_REASONS,
  type ReviewReportReason,
  type TeamReview,
} from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { Stars } from '../../shared/ui/stars';
import { ReviewsApi } from './reviews.api';

/** One rating on the teacher's page (M2.4c), with its answer and its report. */
@Component({
  selector: 'app-team-review',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LxDatePipe, Button, Icon, Stars],
  host: { class: 'block' },
  template: `
    @let r = review();
    <article class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <strong class="text-body font-semibold"
          ><bdi>{{ r.name }}</bdi></strong
        >
        <app-stars [value]="r.stars" />
        <span class="text-caption text-muted"
          ><bdi>{{ r.course.title }}</bdi></span
        >
        <time class="num ms-auto text-tag text-muted" [attr.datetime]="r.createdAt">{{
          r.createdAt | lxDate: day
        }}</time>
      </div>

      @if (r.comment) {
        <p class="m-0 text-body break-words whitespace-pre-line">
          <bdi>{{ r.comment }}</bdi>
        </p>
      } @else {
        <p class="m-0 text-caption text-muted">{{ 'reviews.noComment' | transloco }}</p>
      }

      @if (r.hiddenReason) {
        <p class="m-0 rounded-row bg-row p-3 text-caption">
          {{ 'reviews.hiddenTeam' | transloco }} <bdi>{{ r.hiddenReason }}</bdi>
        </p>
      } @else if (r.report) {
        <p class="m-0 flex items-start gap-1.5 text-caption text-muted">
          <app-icon name="flag" [size]="14" class="mt-0.5" />
          {{ 'reviews.reportState.' + r.report.state | transloco }}
        </p>
      }

      @if (r.reply && open() !== 'reply') {
        <div class="flex flex-col gap-1 rounded-row bg-row p-3">
          <span class="text-tag font-medium text-muted">{{ 'reviews.yourReply' | transloco }}</span>
          <p class="m-0 text-body break-words whitespace-pre-line">
            <bdi>{{ r.reply }}</bdi>
          </p>
        </div>
      }

      @switch (open()) {
        @case ('reply') {
          <form class="flex flex-col gap-2" (submit)="$event.preventDefault(); reply(text.value)">
            <label class="text-caption font-medium" [attr.for]="'reply-' + r.id">{{
              'reviews.yourReply' | transloco
            }}</label>
            <textarea
              #text
              [id]="'reply-' + r.id"
              rows="3"
              class="lx-input min-h-20 py-2.5"
              [maxLength]="replyMax"
              [value]="r.reply ?? ''"
            ></textarea>
            <span class="text-tag text-muted">{{ 'reviews.replyHint' | transloco }}</span>
            <div class="flex flex-wrap gap-2">
              <button appButton type="submit" variant="ink" size="sm" [loading]="busy()">
                {{ 'common.save' | transloco }}
              </button>
              <button appButton type="button" variant="ghost" size="sm" (click)="show(null)">
                {{ 'common.cancel' | transloco }}
              </button>
              @if (r.reply) {
                <button
                  appButton
                  type="button"
                  variant="ghost"
                  size="sm"
                  class="ms-auto"
                  (click)="reply('')"
                >
                  <app-icon name="trash" [size]="14" />{{ 'reviews.removeReply' | transloco }}
                </button>
              }
            </div>
          </form>
        }
        @case ('report') {
          <form class="flex flex-col gap-3" (submit)="$event.preventDefault(); report(note.value)">
            <fieldset class="m-0 flex flex-col gap-2 border-0 p-0">
              <legend class="mb-2 p-0 text-caption font-medium">
                {{ 'reviews.reportWhy' | transloco }}
              </legend>
              @for (why of reasons; track why) {
                <label class="flex cursor-pointer items-center gap-2 text-body">
                  <input
                    type="radio"
                    class="accent-[var(--lx-accent)]"
                    [name]="'why-' + r.id"
                    [checked]="reason() === why"
                    (change)="reason.set(why)"
                  />
                  {{ 'reviews.reason.' + why | transloco }}
                </label>
              }
            </fieldset>
            <div class="flex flex-col gap-1.5">
              <label class="text-caption font-medium" [attr.for]="'note-' + r.id"
                >{{ 'reviews.reportNote' | transloco }}
                @if (reason() !== 'OTHER') {
                  <span class="font-normal text-muted">{{ 'common.optional' | transloco }}</span>
                }
              </label>
              <textarea
                #note
                [id]="'note-' + r.id"
                rows="2"
                class="lx-input min-h-16 py-2.5"
                [maxLength]="noteMax"
              ></textarea>
            </div>
            <span class="text-tag text-muted">{{ 'reviews.reportHint' | transloco }}</span>
            <div class="flex flex-wrap gap-2">
              <button appButton type="submit" variant="ink" size="sm" [loading]="busy()">
                {{ 'reviews.sendReport' | transloco }}
              </button>
              <button appButton type="button" variant="ghost" size="sm" (click)="show(null)">
                {{ 'common.cancel' | transloco }}
              </button>
            </div>
          </form>
        }
        @default {
          @if (!r.hiddenReason) {
            <div class="flex flex-wrap gap-2">
              <button appButton type="button" variant="outline" size="sm" (click)="show('reply')">
                <app-icon name="chat" [size]="14" />{{
                  (r.reply ? 'reviews.editReply' : 'reviews.reply') | transloco
                }}
              </button>
              @if (!r.report) {
                <button appButton type="button" variant="ghost" size="sm" (click)="show('report')">
                  <app-icon name="flag" [size]="14" />{{ 'reviews.report' | transloco }}
                </button>
              }
            </div>
          }
        }
      }
      @if (error(); as e) {
        <p class="m-0 text-caption text-accent-text" role="alert">{{ e | transloco }}</p>
      }
    </article>
  `,
})
export class TeamReviewCard {
  private readonly api = inject(ReviewsApi);

  readonly review = input.required<TeamReview>();
  /** The rating as it is now, after an answer or a report. */
  readonly changed = output<TeamReview>();
  /** It changed elsewhere meanwhile: the list should be read again. */
  readonly stale = output();

  protected readonly day = { dateStyle: 'medium' } as const;
  protected readonly reasons = REVIEW_REPORT_REASONS;
  protected readonly replyMax = REVIEW_REPLY_MAX;
  protected readonly noteMax = REVIEW_REPORT_NOTE_MAX;
  protected readonly open = signal<'reply' | 'report' | null>(null);
  protected readonly reason = signal<ReviewReportReason>('ABUSE');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  constructor() {
    effect(() => {
      this.review();
      untracked(() => this.show(null));
    });
  }

  protected show(form: 'reply' | 'report' | null): void {
    this.open.set(form);
    this.error.set(null);
  }

  protected reply(text: string): void {
    void this.run(() => this.api.reply(this.review(), text));
  }

  protected report(note: string): void {
    if (this.reason() === 'OTHER' && !note.trim()) {
      this.error.set('reviews.noteNeeded');
      return;
    }
    void this.run(() => this.api.report(this.review(), this.reason(), note));
  }

  private async run(work: () => Promise<TeamReview>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      this.changed.emit(await work());
    } catch (e) {
      const error = toApiError(e);
      this.error.set(error.messageKey);
      if (error.code === 'REVIEW_NOT_FOUND') this.stale.emit();
    } finally {
      this.busy.set(false);
    }
  }
}
