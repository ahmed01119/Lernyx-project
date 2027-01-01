import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './settings.ts';

export type Lang = 'ar' | 'en';
type Tree = { [key: string]: string | Tree };

const files = Object.fromEntries(
  (['ar', 'en'] as const).map((lang) => [
    lang,
    JSON.parse(readFileSync(join(ROOT, `apps/web/src/app/core/i18n/${lang}.json`), 'utf8')) as Tree,
  ]),
) as Record<Lang, Tree>;

/** The site's own words for a key, so a test reads the page as a person in that language does. */
export function textsOf(lang: Lang) {
  return (key: string, values: Record<string, string | number> = {}): string => {
    const text = key
      .split('.')
      .reduce<string | Tree | undefined>(
        (at, part) => (typeof at === 'object' ? at[part] : undefined),
        files[lang],
      );
    if (typeof text !== 'string') throw new Error(`No text for ${key} in ${lang}`);
    return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, name: string) => String(values[name] ?? ''));
  };
}
