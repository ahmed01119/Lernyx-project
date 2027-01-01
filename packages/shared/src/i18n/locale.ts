import { z } from 'zod';

import { DEFAULT_LOCALE, type Locale, SUPPORTED_LOCALES } from './locale-codes.js';

export const localeSchema = z.enum(SUPPORTED_LOCALES);

// Picks a supported locale from an Accept-Language style value, falling back to the default.
export function resolveLocale(value: string | null | undefined): Locale {
  if (!value) return DEFAULT_LOCALE;
  for (const part of value.split(',')) {
    const tag = part.split(';')[0]?.trim().toLowerCase().slice(0, 2);
    const parsed = localeSchema.safeParse(tag);
    if (parsed.success) return parsed.data;
  }
  return DEFAULT_LOCALE;
}
