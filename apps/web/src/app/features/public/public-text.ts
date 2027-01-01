import type { LocalizedName } from '@edu/shared';
import { whatsappUrl } from '@edu/shared';

/** A taxonomy name in the page's language. */
export const nameIn = (name: LocalizedName, lang: string): string =>
  lang === 'en' ? name.en : name.ar;

/** wa.me address with a first message already typed. */
export const whatsappWith = (e164: string, message: string): string =>
  `${whatsappUrl(e164)}?text=${encodeURIComponent(message)}`;
