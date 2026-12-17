import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { computed, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { DEFAULT_LOCALE, isLocale, type Locale, LOCALE_DIRECTION } from '@edu/shared';

/** localStorage key; index.html reads it before the first paint. */
export const LANG_STORAGE_KEY = 'lx.lang';

/**
 * The interface language (D14). Switching is instant (Transloco runtime switching, R8) and also
 * sets `lang` and `dir` on <html>, which drives the font and the RTL/LTR layout.
 */
@Injectable({ providedIn: 'root' })
export class LanguageService {
  private readonly transloco = inject(TranslocoService);
  private readonly document = inject(DOCUMENT);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly lang = signal<Locale>(this.saved());
  readonly dir = computed(() => LOCALE_DIRECTION[this.lang()]);
  /** Intl locale: Arabic text with Western digits (D69). */
  readonly intlLocale = computed(() => (this.lang() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB'));

  constructor() {
    this.apply(this.lang());
  }

  set(lang: Locale): void {
    this.lang.set(lang);
    this.apply(lang);
    if (this.browser) localStorage.setItem(LANG_STORAGE_KEY, lang);
  }

  toggle(): void {
    this.set(this.lang() === 'ar' ? 'en' : 'ar');
  }

  formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(this.intlLocale(), options).format(value);
  }

  formatDate(
    iso: string | Date,
    options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' },
  ): string {
    return new Intl.DateTimeFormat(this.intlLocale(), options).format(new Date(iso));
  }

  private saved(): Locale {
    if (!this.browser) return DEFAULT_LOCALE;
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    return isLocale(saved) ? saved : DEFAULT_LOCALE;
  }

  private apply(lang: Locale): void {
    const root = this.document.documentElement;
    root.lang = lang;
    root.dir = LOCALE_DIRECTION[lang];
    this.transloco.setActiveLang(lang);
  }
}
