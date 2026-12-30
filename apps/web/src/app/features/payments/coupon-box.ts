import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, type ValidatorFn } from '@angular/forms';
import { type CouponQuote, normalizeCoupon, type TransferCheckout } from '@edu/shared';
import { TranslocoPipe } from '@jsverse/transloco';
import { Button } from '../../shared/ui/button';
import { FormField } from '../../shared/ui/form-field';
import { Icon } from '../../shared/ui/icon';
import { FormState, required } from '../auth/form-helpers';
import { LxMoneyPipe } from '../commerce/price-text';
import { PaymentsApi } from './payments.api';

const couponCode: ValidatorFn = (c) =>
  !c.value || normalizeCoupon(String(c.value)) ? null : { code: 'INVALID_COUPON' };

/** Where a student types a coupon (M8.1), above the accounts: before any money is sent. */
@Component({
  selector: 'app-coupon-box',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, TranslocoPipe, LxMoneyPipe, Button, FormField, Icon],
  host: { class: 'block rounded-card bg-card p-5 shadow-card sm:p-6' },
  template: `
    @if (quote(); as q) {
      <div class="flex flex-wrap items-center gap-3" role="status">
        <span
          class="flex size-10 flex-none items-center justify-center rounded-full bg-positive-soft text-positive-text"
        >
          <app-icon name="check" [size]="18" />
        </span>
        <span class="flex min-w-40 flex-1 flex-col">
          <strong class="num text-body font-semibold"
            ><bdi>{{ q.code }}</bdi></strong
          >
          <span class="num text-caption text-muted">{{
            'payments.coupon.saved' | transloco: { amount: (q.discountPiasters | lxMoney) }
          }}</span>
        </span>
        <button appButton type="button" variant="ghost" size="sm" (click)="remove()">
          {{ 'payments.coupon.remove' | transloco }}
        </button>
      </div>
    } @else {
      <form
        [formGroup]="form"
        (ngSubmit)="apply()"
        class="flex items-start gap-2"
        [class.lx-shake]="state.shake()"
        novalidate
      >
        <app-field
          class="min-w-0 flex-1"
          for="coupon"
          [label]="'payments.coupon.label' | transloco"
          [hint]="'payments.coupon.hint' | transloco"
          [error]="state.field('code')"
        >
          <input
            class="lx-input num uppercase"
            id="coupon"
            formControlName="code"
            dir="ltr"
            autocomplete="off"
            spellcheck="false"
            maxlength="40"
            [attr.aria-invalid]="!!state.field('code') || !!state.error()"
          />
          @if (state.error(); as e) {
            <span role="alert" class="text-caption text-accent-text">{{
              e.messageKey | transloco
            }}</span>
          }
        </app-field>
        <button
          appButton
          type="submit"
          variant="outline"
          class="mt-[26px] flex-none"
          [loading]="state.busy()"
        >
          {{ 'payments.coupon.apply' | transloco }}
        </button>
      </form>
    }
  `,
})
export class CouponBox implements OnInit {
  private readonly api = inject(PaymentsApi);

  readonly checkout = input.required<TransferCheckout>();
  readonly quoted = output<CouponQuote | null>();

  protected readonly quote = signal<CouponQuote | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({
    code: ['', [required, couponCode]],
  });
  protected readonly state = new FormState(this.form);

  /** A refused receipt is usually sent again with the same coupon: the money went out with it. */
  ngOnInit(): void {
    const { latest } = this.checkout();
    if (latest?.state !== 'REJECTED' || !latest.coupon) return;
    this.form.setValue({ code: latest.coupon.code });
    void this.apply();
  }

  /** Works the coupon out again after the teacher changed the price. */
  async again(): Promise<void> {
    if (this.quote()) await this.apply();
  }

  protected async apply(): Promise<void> {
    const { teacher, target, gift } = this.checkout();
    let quote: CouponQuote | null = null;
    await this.state.submit(async () => {
      quote = await this.api.tryCoupon(teacher.slug, target, this.form.getRawValue().code, gift);
    });
    this.quote.set(quote);
    this.quoted.emit(quote);
  }

  protected remove(): void {
    this.form.reset();
    this.quote.set(null);
    this.quoted.emit(null);
  }
}
