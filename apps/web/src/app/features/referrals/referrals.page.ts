import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ReferralBoard } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LxDiscountPipe, REFERRAL_LOOKS } from './discount-text';
import { ReferralProgramForm } from './program-form';
import { ReferralsApi } from './referrals.api';

/** Referrals (M8.5): what an invitation earns, and who brought whom. `commerce.coupon.manage`. */
@Component({
  selector: 'app-referrals-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    LxDiscountPipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    ReferralProgramForm,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <a
        routerLink="../"
        class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
      >
        <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
          'coupons.title' | transloco
        }}
      </a>
      <div class="flex flex-col gap-0.5">
        <h1 class="m-0 text-title font-semibold">{{ 'referrals.title' | transloco }}</h1>
        <p class="m-0 text-caption text-muted">{{ 'referrals.subtitle' | transloco }}</p>
      </div>

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (board(); as b) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card sm:p-6">
          @if (b.program && !editing()) {
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="flex flex-col gap-1">
                <span
                  class="self-start rounded-full px-2.5 py-0.5 text-tag font-medium"
                  [class]="
                    b.program.active ? 'bg-positive-soft text-positive-text' : 'bg-row text-muted'
                  "
                  >{{ (b.program.active ? 'referrals.on' : 'referrals.off') | transloco }}</span
                >
                <strong class="num text-heading font-semibold">{{
                  b.program.discount | lxDiscount
                }}</strong>
                <span class="num text-caption text-muted">
                  {{ b.program.couponDays | lxCount: 'referrals.lasts' }} ·
                  @if (b.program.maxRewards; as max) {
                    {{ max | lxCount: 'referrals.max' }}
                  } @else {
                    {{ 'referrals.noMax' | transloco }}
                  }
                </span>
              </div>
              <button
                appButton
                type="button"
                variant="outline"
                size="sm"
                (click)="editing.set(true)"
              >
                <app-icon name="pencil" [size]="15" />{{ 'referrals.edit' | transloco }}
              </button>
            </div>
          } @else {
            <app-referral-program-form
              [program]="b.program"
              (saved)="saved($event)"
              (cancelled)="editing.set(false)"
            />
          }
        </section>

        @if (failed(); as message) {
          <app-alert>{{ message | transloco }}</app-alert>
        }
        @if (b.items.length) {
          <h2 class="m-0 text-heading font-semibold">{{ 'referrals.list' | transloco }}</h2>
          <ul class="m-0 grid list-none items-start gap-3 p-0 md:grid-cols-2">
            @for (r of b.items; track r.id; let i = $index) {
              <li
                class="lx-rise flex flex-col gap-4 rounded-card bg-card p-5 shadow-card"
                [style.--i]="i"
              >
                <div class="flex items-start justify-between gap-3">
                  <dl class="m-0 grid min-w-0 flex-1 grid-cols-2 gap-3 text-caption">
                    <div class="flex min-w-0 flex-col">
                      <dt class="text-muted">{{ 'referrals.inviter' | transloco }}</dt>
                      <dd class="m-0 font-medium break-words">
                        <bdi>{{ r.inviter.fullName }}</bdi>
                      </dd>
                    </div>
                    <div class="flex min-w-0 flex-col">
                      <dt class="text-muted">{{ 'referrals.friend' | transloco }}</dt>
                      <dd class="m-0 font-medium break-words">
                        <bdi>{{ r.friend.fullName }}</bdi>
                      </dd>
                    </div>
                  </dl>
                  <span
                    class="flex-none rounded-full px-2.5 py-0.5 text-tag font-medium"
                    [class]="looks[r.state]"
                    >{{ 'referrals.state.' + r.state | transloco }}</span
                  >
                </div>
                <p class="num m-0 text-caption text-muted">
                  {{ r.discount | lxDiscount }} ·
                  @if (r.expiresOn; as last) {
                    {{ 'referrals.until' | transloco: { date: (last | lxDate: day) } }}
                  } @else {
                    {{ r.createdAt | lxDate: moment }}
                  }
                </p>
                @if (r.state === 'READY') {
                  @if (stopping() === r.id) {
                    <div class="flex flex-col gap-3 rounded-row bg-accent-soft p-4">
                      <p class="m-0 text-caption text-accent-text">
                        {{ 'referrals.stopConfirm' | transloco }}
                      </p>
                      <div class="flex flex-wrap gap-2">
                        <button
                          appButton
                          type="button"
                          variant="accent"
                          size="sm"
                          [loading]="busy()"
                          (click)="stop(r.id)"
                        >
                          {{ 'referrals.stop' | transloco }}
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
                      (click)="stopping.set(r.id)"
                    >
                      {{ 'referrals.stop' | transloco }}
                    </button>
                  }
                }
              </li>
            }
          </ul>
        } @else if (b.program) {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="users"
              [title]="'referrals.emptyTitle' | transloco"
              [body]="'referrals.emptyBody' | transloco"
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
export class ReferralsPage {
  private readonly api = inject(ReferralsApi);

  protected readonly looks = REFERRAL_LOOKS;
  /** A day of the calendar, and the day of a moment. */
  protected readonly day = { dateStyle: 'medium', timeZone: 'UTC' } as const;
  protected readonly moment = { dateStyle: 'medium' } as const;
  protected readonly board = signal<ReferralBoard | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly editing = signal(false);
  /** The invitation whose coupon is about to be stopped. */
  protected readonly stopping = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly failed = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.board.set(await this.api.board());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected saved(board: ReferralBoard): void {
    this.board.set(board);
    this.editing.set(false);
  }

  protected async stop(id: string): Promise<void> {
    this.busy.set(true);
    this.failed.set(null);
    try {
      this.board.set(await this.api.stop(id));
    } catch (e) {
      // Used meanwhile: show how it stands, with what happened.
      this.failed.set(toApiError(e).messageKey);
      await this.load();
    }
    this.stopping.set(null);
    this.busy.set(false);
  }
}
