import { inject, Pipe, type PipeTransform } from '@angular/core';
import {
  type AccessTerms,
  type InstallmentOffer,
  type InstallmentTerms,
  type PaymentInstallment,
  splitPrice,
} from '@edu/shared';
import { TranslocoService } from '@jsverse/transloco';
import { LxCountPipe } from '../../core/i18n/count.pipe';
import { LanguageService } from '../../core/i18n/language.service';

/** An amount in piasters as pounds, e.g. «350 ج.م» / "EGP 350" (D69 digits). */
@Pipe({ name: 'lxMoney', pure: false })
export class LxMoneyPipe implements PipeTransform {
  private readonly language = inject(LanguageService);
  private readonly transloco = inject(TranslocoService);

  transform(piasters: number | null | undefined): string {
    if (piasters == null) return '';
    this.language.lang();
    const amount = this.language.formatNumber(piasters / 100, { maximumFractionDigits: 2 });
    return this.transloco.translate('pricing.money', { amount });
  }
}

/** How long a buyer keeps access, in words: until a day, N days from buying, or always. */
@Pipe({ name: 'lxAccess', pure: false })
export class LxAccessPipe implements PipeTransform {
  private readonly language = inject(LanguageService);
  private readonly transloco = inject(TranslocoService);
  private readonly count = new LxCountPipe();

  /**
   * `from`: what days are counted from: buying it (a price), using a code (`CODE`), or the team
   * accepting a receipt (`RECEIPT`).
   */
  transform(
    terms: AccessTerms | null | undefined,
    from: 'PRICE' | 'CODE' | 'RECEIPT' = 'PRICE',
  ): string {
    if (!terms) return '';
    this.language.lang();
    switch (terms.kind) {
      case 'UNTIL_DATE':
        return this.transloco.translate('pricing.access.UNTIL_DATE', {
          // A day on Egypt's calendar: shown as that day wherever the page is rendered.
          date: this.language.formatDate(`${terms.until}T00:00:00Z`, {
            dateStyle: 'medium',
            timeZone: 'UTC',
          }),
        });
      case 'DAYS':
        return this.transloco.translate(
          `pricing.access.${from === 'PRICE' ? 'DAYS' : `${from}_DAYS`}`,
          {
            days: this.count.transform(terms.days, 'pricing.dayCount'),
          },
        );
      default:
        return this.transloco.translate('pricing.access.FOREVER');
    }
  }
}

/** The parts a price can be paid in (M8.3), e.g. «أو على 3 أقساط: 334 ج.م الآن، ثم 333 ج.م كل 30 يومًا». */
@Pipe({ name: 'lxOffer', pure: false })
export class LxOfferPipe implements PipeTransform {
  private readonly transloco = inject(TranslocoService);
  private readonly count = new LxCountPipe();
  private readonly money = new LxMoneyPipe();

  /** `pricePiasters` splits a price that comes without its amounts. */
  transform(terms: InstallmentTerms | InstallmentOffer, pricePiasters = 0): string {
    const { count, everyDays } = terms;
    const amounts = 'amounts' in terms ? terms.amounts : splitPrice(pricePiasters, count);
    return this.transloco.translate('installments.offer', {
      count: this.count.transform(count, 'installments.count'),
      first: this.money.transform(amounts[0]),
      rest: this.money.transform(amounts[1]),
      days: this.count.transform(everyDays, 'pricing.dayCount'),
    });
  }
}

/** Which part of a price a payment is (M8.3), e.g. «القسط 2 من 3». */
@Pipe({ name: 'lxPart', pure: false })
export class LxPartPipe implements PipeTransform {
  private readonly language = inject(LanguageService);
  private readonly transloco = inject(TranslocoService);

  transform(part: PaymentInstallment | null | undefined): string {
    if (!part) return '';
    this.language.lang();
    return this.transloco.translate('installments.part', {
      no: this.language.formatNumber(part.no),
      count: this.language.formatNumber(part.count),
    });
  }
}
