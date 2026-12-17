import { inject, Pipe, type PipeTransform } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { LanguageService } from './language.service';

/**
 * A count with its noun in the right plural form of the active language, e.g. «درس واحد»,
 * «درسان», «3 دروس», «11 درسًا». `key` names a group of forms in the translation files
 * (`zero`, `one`, `two`, `few`, `many`, `other`; English needs only `one` and `other`).
 */
@Pipe({ name: 'lxCount', pure: false })
export class LxCountPipe implements PipeTransform {
  private readonly language = inject(LanguageService);
  private readonly transloco = inject(TranslocoService);

  transform(value: number, key: string): string {
    const lang = this.language.lang();
    const category = new Intl.PluralRules(lang).select(value);
    // Intl gives the forms each language uses, so every form it can return is in the files.
    return this.transloco.translate(
      `${key}.${category}`,
      { n: this.language.formatNumber(value) },
      lang,
    );
  }
}
