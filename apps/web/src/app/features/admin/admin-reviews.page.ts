import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { type AdminReview, REVIEW_HIDE_REASON_MAX } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { Button } from '../../shared/ui/button';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { Stars } from '../../shared/ui/stars';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { ReviewsApi } from '../reviews/reviews.api';

type View = 'open' | 'answered';

/** Ratings teachers reported (M2.4c): the Super Admin hides one, saying why, or keeps it. */
@Component({
  selector: 'app-admin-reviews',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxDatePipe,
    Button,
    Segmented,
    Stars,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-1">
        <h1 class="m-0 text-title font-semibold">{{ 'admin.reviews.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'admin.reviews.subtitle' | transloco }}</p>
      </div>
      <app-segmented
        class="w-full max-w-sm"
        [options]="views()"
        [value]="view()"
        [label]="'admin.reviews.title' | transloco"
        (valueChange)="show($event)"
      />

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (items(); as list) {
        <ul class="m-0 flex list-none flex-col gap-3 p-0">
          @for (r of list; track r.id) {
            <li class="flex flex-col gap-3 rounded-card bg-card p-5 shadow-card">
              <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <strong class="text-body font-semibold"
                  ><bdi>{{ r.fullName }}</bdi></strong
                >
                <app-stars [value]="r.stars" />
                <span class="text-caption text-muted">
                  <bdi>{{ r.course.title }}</bdi> ·
                  <a
                    [routerLink]="['/admin/workspaces', r.workspace.id]"
                    class="text-muted hover:text-fg"
                    ><bdi>{{ r.workspace.name }}</bdi></a
                  >
                </span>
                <time class="num ms-auto text-tag text-muted" [attr.datetime]="r.reportedAt">{{
                  r.reportedAt | lxDate: moment
                }}</time>
              </div>
              <p class="m-0 text-body break-words whitespace-pre-line">
                @if (r.comment) {
                  <bdi>{{ r.comment }}</bdi>
                } @else {
                  <span class="text-muted">{{ 'reviews.noComment' | transloco }}</span>
                }
              </p>
              @if (r.report; as report) {
                <p class="m-0 rounded-row bg-row p-3 text-caption">
                  <span class="text-muted">{{ 'admin.reviews.reported' | transloco }}</span>
                  <strong class="font-semibold">
                    {{ 'reviews.reason.' + report.reason | transloco }}</strong
                  >
                  @if (report.note) {
                    <span class="mt-1 block"
                      ><bdi>{{ report.note }}</bdi></span
                    >
                  }
                </p>
              }
              @if (r.hiddenReason) {
                <p class="m-0 text-caption text-accent-text">
                  {{ 'admin.reviews.hidden' | transloco }} <bdi>{{ r.hiddenReason }}</bdi>
                </p>
              }

              @if (hiding() === r.id) {
                <form
                  class="flex flex-col gap-2"
                  (submit)="$event.preventDefault(); decide(r, true, why.value)"
                >
                  <label class="text-caption font-medium" [attr.for]="'why-' + r.id">{{
                    'admin.reviews.why' | transloco
                  }}</label>
                  <textarea
                    #why
                    [id]="'why-' + r.id"
                    rows="2"
                    class="lx-input min-h-16 py-2.5"
                    [maxLength]="max"
                  ></textarea>
                  <span class="text-tag text-muted">{{ 'admin.reviews.whyHint' | transloco }}</span>
                  <div class="flex flex-wrap gap-2">
                    <button
                      appButton
                      type="submit"
                      variant="accent"
                      size="sm"
                      [loading]="busy() === r.id"
                    >
                      {{ 'admin.reviews.hide' | transloco }}
                    </button>
                    <button appButton type="button" variant="ghost" size="sm" (click)="ask(null)">
                      {{ 'common.cancel' | transloco }}
                    </button>
                  </div>
                </form>
              } @else {
                <div class="flex flex-wrap gap-2">
                  @if (!r.hiddenReason) {
                    <button appButton type="button" variant="accent" size="sm" (click)="ask(r.id)">
                      {{ 'admin.reviews.hide' | transloco }}
                    </button>
                  }
                  @if (r.report?.state !== 'DISMISSED') {
                    <button
                      appButton
                      type="button"
                      variant="outline"
                      size="sm"
                      [loading]="busy() === r.id"
                      (click)="decide(r, false, '')"
                    >
                      {{
                        (r.hiddenReason ? 'admin.reviews.restore' : 'admin.reviews.keep')
                          | transloco
                      }}
                    </button>
                  }
                </div>
              }
              @if (error()?.id === r.id) {
                <p class="m-0 text-caption text-accent-text" role="alert">
                  {{ error()!.key | transloco }}
                </p>
              }
            </li>
          } @empty {
            <li class="rounded-card bg-card shadow-card">
              <app-empty-state icon="flag" [title]="'admin.reviews.empty.' + view() | transloco" />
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
    </div>
  `,
})
export class AdminReviewsPage {
  private readonly api = inject(ReviewsApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  protected readonly moment = { dateStyle: 'medium', timeStyle: 'short' } as const;
  protected readonly max = REVIEW_HIDE_REASON_MAX;
  protected readonly view = signal<View>('open');
  protected readonly items = signal<AdminReview[] | null>(null);
  protected readonly next = signal<string | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly loadingMore = signal(false);
  /** The rating whose "why hide it" form is open, and the one being answered. */
  protected readonly hiding = signal<string | null>(null);
  protected readonly busy = signal<string | null>(null);
  protected readonly error = signal<{ id: string; key: string } | null>(null);

  protected readonly views = computed<SegmentOption<View>[]>(() => {
    this.language.lang();
    const open = this.api.openReports();
    const label = this.transloco.translate('admin.reviews.view.open');
    return [
      { value: 'open', label: open ? `${label} (${open})` : label },
      { value: 'answered', label: this.transloco.translate('admin.reviews.view.answered') },
    ];
  });

  constructor() {
    void this.load();
    void this.api.refreshReports();
  }

  protected show(view: View): void {
    this.view.set(view);
    void this.load();
  }

  protected ask(id: string | null): void {
    this.hiding.set(id);
    this.error.set(null);
  }

  protected async load(): Promise<void> {
    const view = this.view();
    this.items.set(null);
    this.loadError.set(null);
    this.ask(null);
    try {
      const page = await this.api.reported(view);
      if (view !== this.view()) return;
      this.items.set(page.data);
      this.next.set(page.nextCursor);
    } catch (e) {
      if (view === this.view()) this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected async more(): Promise<void> {
    const [view, cursor] = [this.view(), this.next()];
    if (!cursor) return;
    this.loadingMore.set(true);
    try {
      const page = await this.api.reported(view, cursor);
      if (view !== this.view()) return;
      this.items.update((list) => [...(list ?? []), ...page.data]);
      this.next.set(page.nextCursor);
    } catch {
      // The button stays, to try again.
    } finally {
      this.loadingMore.set(false);
    }
  }

  protected async decide(review: AdminReview, hide: boolean, reason: string): Promise<void> {
    if (this.busy()) return;
    if (hide && !reason.trim()) {
      this.error.set({ id: review.id, key: 'admin.reviews.whyNeeded' });
      return;
    }
    this.busy.set(review.id);
    this.error.set(null);
    try {
      const now = await this.api.decide(review, hide, reason);
      this.hiding.set(null);
      // Answered ones leave the waiting list; in the other list they change in place.
      this.items.update(
        (list) =>
          (this.view() === 'open'
            ? list?.filter((r) => r.id !== now.id)
            : list?.map((r) => (r.id === now.id ? now : r))) ?? null,
      );
    } catch (e) {
      this.error.set({ id: review.id, key: toApiError(e).messageKey });
    } finally {
      this.busy.set(null);
    }
  }
}
