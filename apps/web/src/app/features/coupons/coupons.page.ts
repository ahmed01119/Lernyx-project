import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Coupon, CouponTargetOption } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LxDatePipe } from '../../core/i18n/format.pipes';
import { Alert } from '../../shared/ui/alert';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LxMoneyPipe } from '../commerce/price-text';
import { CouponForm } from './coupon-form';
import { CouponsApi } from './coupons.api';

/** Discount coupons (M8.1): each with its discount, limits and uses. `commerce.coupon.manage`. */
@Component({
  selector: 'app-coupons-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxCountPipe,
    LxDatePipe,
    LxMoneyPipe,
    Alert,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    CouponForm,
  ],
  template: `
    <div class="flex flex-col gap-5">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-col gap-0.5">
          <h1 class="m-0 text-title font-semibold">{{ 'coupons.title' | transloco }}</h1>
          <p class="m-0 text-caption text-muted">{{ 'coupons.subtitle' | transloco }}</p>
        </div>
        <div class="flex flex-wrap gap-2">
          <a appButton variant="outline" routerLink="referrals">
            <app-icon name="users" [size]="17" />{{ 'referrals.title' | transloco }}
          </a>
          @if (coupons()?.length && !adding()) {
            <button appButton type="button" variant="accent" (click)="startAdding()">
              <app-icon name="plus" [size]="18" />{{ 'coupons.add' | transloco }}
            </button>
          }
        </div>
      </div>

      @if (adding()) {
        <section class="flex flex-col gap-4 rounded-card bg-card p-5 shadow-card">
          <h2 class="m-0 text-heading font-semibold">{{ 'coupons.add' | transloco }}</h2>
          @if (targets(); as list) {
            <app-coupon-form
              [targets]="list"
              (saved)="saved($event)"
              (cancelled)="adding.set(false)"
            />
          } @else if (error(); as e) {
            <app-alert>{{ e | transloco }}</app-alert>
          } @else {
            <app-skeleton-rows [rows]="3" />
          }
        </section>
      } @else if (error(); as e) {
        <app-alert>{{ e | transloco }}</app-alert>
      }

      @if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else if (coupons(); as list) {
        @if (list.length) {
          <ul class="m-0 grid list-none items-start gap-3 p-0 md:grid-cols-2">
            @for (c of list; track c.id; let i = $index) {
              <li
                class="lx-rise flex flex-col gap-4 rounded-card bg-card p-5 shadow-card"
                [style.--i]="i"
              >
                <div class="flex items-start justify-between gap-3">
                  <div class="flex min-w-0 flex-col gap-1" [class.text-muted]="c.state !== 'OPEN'">
                    <strong class="num text-heading font-semibold break-all"
                      ><bdi>{{ c.code }}</bdi></strong
                    >
                    <span class="num text-body font-medium">
                      @if (c.discount.kind === 'PERCENT') {
                        {{ 'coupons.off.PERCENT' | transloco: { percent: c.discount.percent } }}
                      } @else {
                        {{
                          'coupons.off.AMOUNT'
                            | transloco: { amount: (c.discount.amountPiasters | lxMoney) }
                        }}
                      }
                    </span>
                    <span class="text-caption text-muted">
                      @if (c.target) {
                        <bdi>{{ c.target.title }}</bdi>
                      } @else {
                        {{ 'coupons.everything' | transloco }}
                      }
                    </span>
                  </div>
                  <span
                    class="flex-none rounded-full px-2.5 py-0.5 text-tag font-medium"
                    [class]="
                      c.state === 'OPEN'
                        ? 'bg-positive-soft text-positive-text'
                        : c.state === 'CLOSED'
                          ? 'bg-row text-muted'
                          : 'bg-accent-soft text-accent-text'
                    "
                    >{{ 'coupons.state.' + c.state | transloco }}</span
                  >
                </div>

                <dl class="num m-0 grid grid-cols-2 gap-x-4 gap-y-3 text-caption">
                  <div class="flex flex-col">
                    <dt class="text-muted">{{ 'coupons.uses' | transloco }}</dt>
                    <dd class="m-0 font-medium">
                      @if (c.maxUses) {
                        {{
                          'coupons.usesOf'
                            | transloco: { used: c.accepted + c.waiting, max: c.maxUses }
                        }}
                      } @else {
                        {{ c.accepted + c.waiting }}
                      }
                      @if (c.waiting) {
                        <span class="block font-normal text-muted">{{
                          c.waiting | lxCount: 'coupons.waitingCount'
                        }}</span>
                      }
                    </dd>
                  </div>
                  <div class="flex flex-col">
                    <dt class="text-muted">{{ 'coupons.lastDay' | transloco }}</dt>
                    <dd class="m-0 font-medium">
                      @if (c.expiresOn) {
                        {{ c.expiresOn | lxDate: day }}
                      } @else {
                        {{ 'coupons.noLastDay' | transloco }}
                      }
                    </dd>
                  </div>
                </dl>
                <p class="m-0 text-caption text-muted">
                  {{ (c.oncePerStudent ? 'coupons.once' : 'coupons.many') | transloco }}
                </p>

                @if (editing() === c.id) {
                  <app-coupon-form
                    [coupon]="c"
                    (saved)="saved($event)"
                    (cancelled)="editing.set(null)"
                  />
                } @else {
                  <div class="flex flex-wrap gap-2">
                    <button appButton type="button" variant="outline" size="sm" (click)="copy(c)">
                      <app-icon [name]="copied() === c.id ? 'check' : 'copy'" [size]="15" />{{
                        (copied() === c.id ? 'payments.copied' : 'coupons.copy') | transloco
                      }}
                    </button>
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      (click)="editing.set(c.id)"
                    >
                      {{ 'coupons.edit' | transloco }}
                    </button>
                    <button
                      appButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      [loading]="toggling() === c.id"
                      (click)="toggle(c)"
                    >
                      {{ (c.active ? 'coupons.close' : 'coupons.open') | transloco }}
                    </button>
                  </div>
                }
              </li>
            }
          </ul>
        } @else if (!adding()) {
          <section class="rounded-card bg-card shadow-card">
            <app-empty-state
              icon="percent"
              [title]="'coupons.emptyTitle' | transloco"
              [body]="'coupons.emptyBody' | transloco"
            >
              <button appButton type="button" variant="accent" class="mt-2" (click)="startAdding()">
                <app-icon name="plus" [size]="18" />{{ 'coupons.add' | transloco }}
              </button>
            </app-empty-state>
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
export class CouponsPage {
  private readonly api = inject(CouponsApi);

  protected readonly day = { dateStyle: 'medium' } as const;
  protected readonly coupons = signal<Coupon[] | null>(null);
  protected readonly loadError = signal<string | null>(null);
  /** What opening the form or closing a coupon ran into. */
  protected readonly error = signal<string | null>(null);
  protected readonly targets = signal<CouponTargetOption[] | null>(null);
  protected readonly adding = signal(false);
  protected readonly editing = signal<string | null>(null);
  protected readonly toggling = signal<string | null>(null);
  protected readonly copied = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadError.set(null);
    try {
      this.coupons.set(await this.api.list());
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
    }
  }

  protected async startAdding(): Promise<void> {
    this.editing.set(null);
    this.adding.set(true);
    this.error.set(null);
    if (this.targets()) return;
    try {
      this.targets.set(await this.api.targets());
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
    }
  }

  protected saved(list: Coupon[]): void {
    this.coupons.set(list);
    this.adding.set(false);
    this.editing.set(null);
  }

  protected async toggle(c: Coupon): Promise<void> {
    this.toggling.set(c.id);
    this.error.set(null);
    try {
      this.coupons.set(await this.api.save(c, { active: !c.active }));
    } catch (e) {
      this.error.set(toApiError(e).messageKey);
      await this.load();
    }
    this.toggling.set(null);
  }

  protected async copy(c: Coupon): Promise<void> {
    try {
      await navigator.clipboard.writeText(c.code);
    } catch {
      return; // Not allowed here: the code is on screen.
    }
    this.copied.set(c.id);
    setTimeout(() => {
      if (this.copied() === c.id) this.copied.set(null);
    }, 2000);
  }
}
