import { inject, Injectable } from '@angular/core';
import type { FollowupAlert } from '@edu/shared';
import { TranslocoService } from '@jsverse/transloco';
import { LanguageService } from '../../core/i18n/language.service';

/**
 * An alert in a few words, e.g. «لم يشاهد منذ 9 أيام» or «35% في «امتحان الحركة»». Counts take
 * the language's plural forms (`followup.alert.<RULE>.<form>`).
 */
@Injectable({ providedIn: 'root' })
export class AlertWords {
  private readonly transloco = inject(TranslocoService);
  private readonly language = inject(LanguageService);

  of(alert: Pick<FollowupAlert, 'rule' | 'details'>): string {
    const lang = this.language.lang();
    const d = alert.details;
    const counted = (key: string, n: number) =>
      this.transloco.translate(
        `followup.alert.${key}.${new Intl.PluralRules(lang).select(n)}`,
        { n: this.language.formatNumber(n) },
        lang,
      );
    const plain = (key: string, params: Record<string, string>) =>
      this.transloco.translate(`followup.alert.${key}`, params, lang);
    const title = `\u2068${d.title ?? ''}\u2069`;
    switch (alert.rule) {
      case 'INACTIVE':
        return counted(d.never ? 'NEVER' : 'INACTIVE', d.days ?? 0);
      case 'BEHIND':
        return counted('BEHIND', d.count ?? 0);
      case 'MISSED_EXAM':
        return plain('MISSED_EXAM', { title });
      case 'LOW_SCORE':
        return plain('LOW_SCORE', {
          title,
          percent: this.language.formatNumber((d.percent ?? 0) / 100, { style: 'percent' }),
        });
      case 'ACCESS_ENDING':
        return d.days ? counted('ACCESS_ENDING', d.days) : plain('ENDS_TODAY', {});
    }
  }
}
