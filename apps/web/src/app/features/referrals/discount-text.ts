import { inject, Pipe, type PipeTransform } from '@angular/core';
import type { CouponDiscount, ReferralState } from '@edu/shared';
import { TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';

/** «خصم 20%», «خصم 50 جنيهًا». */
@Pipe({ name: 'lxDiscount', pure: false })
export class LxDiscountPipe implements PipeTransform {
  private readonly language = inject(LanguageService);
  private readonly transloco = inject(TranslocoService);

  transform(discount: CouponDiscount): string {
    this.language.lang();
    if (discount.kind === 'PERCENT') {
      return this.transloco.translate('coupons.off.PERCENT', { percent: discount.percent });
    }
    const amount = this.transloco.translate('pricing.money', {
      amount: this.language.formatNumber(discount.amountPiasters / 100),
    });
    return this.transloco.translate('coupons.off.AMOUNT', { amount });
  }
}

export const REFERRAL_LOOKS: Record<ReferralState, string> = {
  WAITING: 'bg-row text-fg',
  READY: 'bg-positive-soft text-positive-text',
  USED: 'bg-row text-muted',
  EXPIRED: 'bg-accent-soft text-accent-text',
  STOPPED: 'bg-row text-muted',
  NO_REWARD: 'bg-row text-muted',
};
