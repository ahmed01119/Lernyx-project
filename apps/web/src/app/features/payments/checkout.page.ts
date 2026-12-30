import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CouponQuote, StudentPayment, TransferCheckout } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { toApiError } from '../../core/api/api-error';
import { Button } from '../../shared/ui/button';
import { Icon } from '../../shared/ui/icon';
import { EmptyState, ErrorState, SkeletonRows } from '../../shared/ui/states';
import { LxAccessPipe, LxMoneyPipe } from '../commerce/price-text';
import { CouponBox } from './coupon-box';
import { PaymentCard } from './payment-card';
import { PaymentsApi } from './payments.api';
import { ReceiptForm } from './receipt-form';

/**
 * Paying for a course or book by transfer (M2.3), /learn/pay/:slug/:kind/:targetId. Anything that
 * would stop the payment shows here instead of the numbers, before any money is sent.
 */
@Component({
  selector: 'app-checkout-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    TranslocoPipe,
    LxMoneyPipe,
    LxAccessPipe,
    Button,
    Icon,
    EmptyState,
    ErrorState,
    SkeletonRows,
    CouponBox,
    PaymentCard,
    ReceiptForm,
  ],
  template: `
    <div class="mx-auto flex w-full max-w-[720px] flex-col gap-5">
      @if (checkout(); as c) {
        <a
          [routerLink]="page()"
          class="flex items-center gap-1.5 self-start text-caption text-muted no-underline hover:text-fg"
        >
          <app-icon name="arrow-back" [size]="16" class="rtl:-scale-x-100" />{{
            'payments.back.' + c.target.kind | transloco
          }}
        </a>
        <header class="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div class="flex min-w-0 flex-col gap-0.5">
            <h1 class="m-0 text-title font-semibold">{{ 'payments.title' | transloco }}</h1>
            <p class="m-0 text-caption text-muted">
              <bdi>{{ c.target.title }}</bdi> · <bdi>{{ c.teacher.name }}</bdi>
            </p>
          </div>
          @if (c.price; as price) {
            <div class="flex flex-col sm:items-end">
              <span class="num flex items-baseline gap-2">
                @if (lowered(); as amount) {
                  <s class="text-body text-muted">{{ price.pricePiasters | lxMoney }}</s>
                  <strong class="text-title font-semibold">{{ amount | lxMoney }}</strong>
                } @else {
                  <strong class="text-title font-semibold">{{
                    price.pricePiasters | lxMoney
                  }}</strong>
                }
              </span>
              <span class="num text-caption text-muted">{{
                price.access | lxAccess: 'RECEIPT'
              }}</span>
            </div>
          }
        </header>

        @if (shown(); as p) {
          <app-payment-card [payment]="p" [retry]="false" (changed)="load()" />
        }
        @if (c.latest?.state !== 'PENDING') {
          @if (c.state === 'OPEN') {
            @if (c.latest?.state === 'APPROVED' && !more()) {
              <button
                appButton
                type="button"
                variant="outline"
                class="self-start"
                (click)="more.set(true)"
              >
                {{ 'payments.renew' | transloco }}
              </button>
            } @else {
              @if (c.coupons || quote()) {
                <app-coupon-box [checkout]="c" (quoted)="quote.set($event)" />
              }
              <app-receipt-form
                [checkout]="c"
                [quote]="quote()"
                (sent)="sent($event)"
                (outdated)="outdated()"
              />
            }
          } @else if (!(c.state === 'HELD' && c.latest?.state === 'APPROVED')) {
            <section class="rounded-card bg-card shadow-card">
              <app-empty-state
                [icon]="c.state === 'HELD' ? 'unlock' : 'receipt'"
                [title]="'payments.closed.' + c.state + '.title' | transloco"
                [body]="'payments.closed.' + c.state + '.body' | transloco"
              >
                <a appButton variant="ink" class="mt-2" [routerLink]="page()">{{
                  'payments.back.' + c.target.kind | transloco
                }}</a>
              </app-empty-state>
            </section>
          }
        }
      } @else if (loadError(); as e) {
        <section class="rounded-card bg-card shadow-card">
          <app-error-state [messageKey]="e" (retry)="load()" />
        </section>
      } @else {
        <section class="rounded-card bg-card p-6 shadow-card">
          <app-skeleton-rows [rows]="4" />
        </section>
      }
    </div>
  `,
})
export class CheckoutPage {
  private readonly api = inject(PaymentsApi);

  /** Route parameters; `kind` is `c` or `b`, as in public addresses. */
  readonly slug = input.required<string>();
  readonly kind = input.required<string>();
  readonly targetId = input.required<string>();

  protected readonly checkout = signal<TransferCheckout | null>(null);
  protected readonly loadError = signal<string | null>(null);
  /** The coupon applied (M8.1): what to send instead of the price. */
  protected readonly quote = signal<CouponQuote | null>(null);
  /** What the coupon makes the price: the one applied, or that of the receipt under review. */
  protected readonly lowered = computed(() => {
    const quote = this.quote();
    if (quote) return quote.pricePiasters;
    const latest = this.checkout()?.latest;
    return latest?.state === 'PENDING' && latest.coupon ? latest.pricePiasters : null;
  });
  private readonly couponBox = viewChild(CouponBox);
  /** The student asked to buy more time after an accepted payment. */
  protected readonly more = signal(false);

  protected readonly page = computed(() => ['/t', this.slug(), this.kind(), this.targetId()]);
  /** The last payment, unless the student withdrew it or has moved on to a new one. */
  protected readonly shown = computed(() => {
    const latest = this.checkout()?.latest;
    if (!latest || latest.state === 'CANCELLED') return null;
    return latest.state === 'APPROVED' && this.more() ? null : latest;
  });

  constructor() {
    effect(() => {
      this.slug();
      this.kind();
      this.targetId();
      untracked(() => void this.load());
    });
  }

  protected async load(): Promise<void> {
    this.checkout.set(null);
    this.more.set(false);
    this.quote.set(null);
    await this.refresh();
  }

  /** Asks again without taking the form away, so what was typed stays. */
  protected async refresh(): Promise<void> {
    this.loadError.set(null);
    try {
      this.checkout.set(
        await this.api.checkout(this.slug(), {
          kind: this.kind() === 'b' ? 'BOOK' : 'COURSE',
          id: this.targetId(),
        }),
      );
    } catch (e) {
      this.loadError.set(toApiError(e).messageKey);
      this.checkout.set(null);
    }
  }

  /** The price moved while the page was open: asks again, for the coupon's price too. */
  protected async outdated(): Promise<void> {
    await this.refresh();
    await this.couponBox()?.again();
  }

  protected sent(payment: StudentPayment): void {
    this.quote.set(null);
    this.checkout.update((c) => c && { ...c, latest: payment });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}
