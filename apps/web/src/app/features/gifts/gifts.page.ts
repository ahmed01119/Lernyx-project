import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { GiftState, TeamGift } from '@edu/shared';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { LanguageService } from '../../core/i18n/language.service';
import { WorkspaceContext } from '../../core/workspace/workspace-context';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Segmented, type SegmentOption } from '../../shared/ui/segmented';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LxMoneyPipe } from '../commerce/price-text';
import { GiftsApi } from './gifts.api';

type View = 'open' | 'closed';

const LOOKS: Record<GiftState, string> = {
  READY: 'bg-row text-fg',
  USED: 'bg-positive-soft text-positive-text',
  STOPPED: 'bg-row text-muted',
  EXPIRED: 'bg-accent-soft text-accent-text',
};

/**
 * Gifts paid by transfer (M8.4): who paid for each and who used it. The code is the payer's; the
 * team can stop one that nobody used yet.
 */
@Component({
  selector: 'app-gifts-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    TranslocoPipe,
    LxDatePipe,
    LxMoneyPipe,
    Alert,
    Button,
    Segmented,
    EmptyState,
    ErrorState,
    SkeletonRows,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'gifts.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'gifts.subtitle' | transloco }}</p>
      </div>
      <app-segmented
        class="w-full max-w-sm"
        [options]="views()"
        [value]="view()"
        [label]="'gifts.title' | transloco"
        (valueChange)="show($event)"
      />
      @if (failed(); as message) {
        <app-alert>{{ message | transloco }}</app-alert>
      }

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (gifts(); as list) {
        @if (list.length) {
          <ul class="m-0 grid list-none items-start gap-3 p-0 md:grid-cols-2">
            @for (g of list; track g.id; let i = $index) {
              <li
                class="lx-rise flex flex-col gap-4 rounded-card bg-card p-5 shadow-card"
                [style.--i]="i"
              >
                <div class="flex items-start justify-between gap-3">
                  <div class="flex min-w-0 flex-col">
                    <strong class="text-heading font-semibold break-words"
                      ><bdi>{{ g.target.title }}</bdi></strong
                    >
                    <span class="num text-caption text-muted">
                      {{ g.pricePiasters | lxMoney }} · {{ 'gifts.tail' | transloco }}
                      <bdi dir="ltr">{{ g.tail }}</bdi>
                    </span>
                  </div>
                  <span
                    class="flex-none rounded-full px-2.5 py-0.5 text-tag font-medium"
                    [class]="looks[g.state]"
                    >{{ 'gifts.state.' + g.state | transloco }}</span
                  >
                </div>
                <dl class="m-0 grid grid-cols-2 gap-3 text-caption">
                  <div class="flex min-w-0 flex-col">
                    <dt class="text-muted">{{ 'gifts.payer' | transloco }}</dt>
                    <dd class="m-0 font-medium break-words">
                      <bdi>{{ g.buyer.fullName }}</bdi>
                      @if (g.buyer.phone; as phone) {
                        <a class="num block font-normal text-muted" [href]="'tel:' + phone"
                          ><bdi dir="ltr">{{ phone }}</bdi></a
                        >
                      }
                    </dd>
                  </div>
                  <div class="flex min-w-0 flex-col">
                    @if (g.usedBy; as person) {
                      <dt class="text-muted">{{ 'gifts.usedBy' | transloco }}</dt>
                      <dd class="m-0 font-medium break-words">
                        <bdi>{{ person.fullName }}</bdi>
                        <span class="num block font-normal text-muted">{{
                          g.usedAt | lxDate: day
                        }}</span>
                      </dd>
                    } @else {
                      <dt class="text-muted">{{ 'gifts.madeOn' | transloco }}</dt>
                      <dd class="num m-0 font-medium">{{ g.createdAt | lxDate: day }}</dd>
                    }
                  </div>
                </dl>
                @if (canAct && g.state === 'READY') {
                  @if (stopping() === g.id) {
                    <div class="flex flex-col gap-3 rounded-row bg-accent-soft p-4">
                      <p class="m-0 text-caption text-accent-text">
                        {{ 'gifts.stopConfirm' | transloco }}
                      </p>
                      <div class="flex flex-wrap gap-2">
                        <button
                          appButton
                          type="button"
                          variant="accent"
                          size="sm"
                          [loading]="busy()"
                          (click)="stop(g)"
                        >
                          {{ 'gifts.stop' | transloco }}
                        </button>
                        <button
                          appButton
                          type="button"
                          variant="ghost"
                          size="sm"
                          (click)="stopping.set(null)"
                        >
                          {{ 'common.cancel' | transloco }}
                        </button>
                      </div>
                    </div>
                  } @else {
                    <button
                      appButton
                      type="button"
                      variant="outline"
                      size="sm"
                      class="self-start"
                      (click)="stopping.set(g.id)"
                    >
                      {{ 'gifts.stop' | transloco }}
                    </button>
                  }
                }
              </li>
            }
          </ul>
        } @else {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="gift"
              [title]="'gifts.empty.' + view() + '.title' | transloco"
              [body]="'gifts.empty.' + view() + '.body' | transloco"
            />
          </section>
        }
      } @else {
        <section class="rounded-card bg-card p-5 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }
    </div>
  `,
})
export class GiftsPage {
  private readonly api = inject(GiftsApi);
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);
  protected readonly canAct = inject(WorkspaceContext).can('commerce.receipt.approve');

  protected readonly looks = LOOKS;
  protected readonly day = { dateStyle: 'medium' } as const;
  protected readonly view = signal<View>('open');
  protected readonly gifts = signal<TeamGift[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  /** The gift about to be stopped. */
  protected readonly stopping = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly failed = signal<string | null>(null);

  protected readonly views = computed<SegmentOption<View>[]>(() => {
    this.language.lang();
    return (['open', 'closed'] as const).map((value) => ({
      value,
      label: this.transloco.translate(`gifts.view.${value}`),
    }));
  });

  constructor() {
    void this.load();
  }

  protected show(view: View): void {
    this.view.set(view);
    this.failed.set(null);
    void this.load();
  }

  protected async load(): Promise<void> {
    const view = this.view();
    this.gifts.set(null);
    this.stopping.set(null);
    this.loadError.set(null);
    try {
      const gifts = await this.api.list(view);
      if (view === this.view()) this.gifts.set(gifts);
    } catch (e) {
      if (view === this.view()) this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected async stop(g: TeamGift): Promise<void> {
    this.busy.set(true);
    this.failed.set(null);
    try {
      await this.api.stop(g);
      // It is with the used and stopped ones from now on.
      this.gifts.update((list) => list?.filter((x) => x.id !== g.id) ?? null);
      this.stopping.set(null);
    } catch (e) {
      const error = toApiError(e);
      // Used meanwhile: show what is left, with what happened.
      if (error.code === 'VERSION_CONFLICT') await this.load();
      this.failed.set(error.messageKey);
    } finally {
      this.busy.set(false);
    }
  }
}
