import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCALE, LOCALE_DIRECTION } from './locale-codes.js';
import { resolveLocale } from './locale.js';

describe('resolveLocale', () => {
  it('falls back to Arabic when nothing is given', () => {
    expect(resolveLocale(undefined)).toBe(DEFAULT_LOCALE);
    expect(resolveLocale('')).toBe('ar');
  });

  it('picks the first supported language in an Accept-Language header', () => {
    expect(resolveLocale('fr-FR,en-US;q=0.8,ar;q=0.5')).toBe('en');
    expect(resolveLocale('ar-EG,en;q=0.9')).toBe('ar');
  });

  it('falls back to Arabic when no language is supported', () => {
    expect(resolveLocale('de,fr')).toBe('ar');
  });
});

describe('LOCALE_DIRECTION', () => {
  it('is right-to-left for Arabic and left-to-right for English', () => {
    expect(LOCALE_DIRECTION.ar).toBe('rtl');
    expect(LOCALE_DIRECTION.en).toBe('ltr');
  });
});
