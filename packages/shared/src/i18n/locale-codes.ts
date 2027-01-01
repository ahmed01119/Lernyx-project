// Supported interface languages (D14). Arabic is the default.
// Kept free of zod so the web app's first bundle can use these without loading the schema library.
export const SUPPORTED_LOCALES = ['ar', 'en'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE = 'ar' satisfies Locale;

// Text direction for each locale; the web app sets `dir` on <html> from this.
export const LOCALE_DIRECTION: Record<Locale, 'rtl' | 'ltr'> = {
  ar: 'rtl',
  en: 'ltr',
};

export function isLocale(value: unknown): value is Locale {
  return (SUPPORTED_LOCALES as readonly unknown[]).includes(value);
}
