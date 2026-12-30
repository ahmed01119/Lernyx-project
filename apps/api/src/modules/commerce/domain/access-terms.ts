import type { AccessTerms } from '@edu/shared';
import type { ProductRow } from '../infrastructure/commerce.schema.js';

type TermColumns = Pick<ProductRow, 'accessKind' | 'accessUntil' | 'accessDays'>;

/** A product's access columns as the terms the API speaks. */
export function termsOf(row: TermColumns): AccessTerms {
  switch (row.accessKind) {
    case 'UNTIL_DATE':
      return { kind: 'UNTIL_DATE', until: row.accessUntil! };
    case 'DAYS':
      return { kind: 'DAYS', days: row.accessDays! };
    default:
      return { kind: 'FOREVER' };
  }
}

/**
 * The last day a student has after buying these terms today (null: it never ends), or undefined
 * when buying them adds nothing. `held` is the access they have now, if any: days are added after
 * its last day, and a fixed day only ever makes it longer.
 */
export function lastDayAfter(
  terms: AccessTerms,
  today: string,
  held?: { endsOn: string | null },
): string | null | undefined {
  if (held && held.endsOn === null) return undefined;
  if (terms.kind === 'FOREVER') return null;
  if (terms.kind === 'DAYS') return addDays(held?.endsOn ?? today, terms.days);
  if (terms.until < today || (held?.endsOn && terms.until <= held.endsOn)) return undefined;
  return terms.until;
}

/** A calendar day (YYYY-MM-DD) plus a number of days. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The terms as columns, with the unused ones cleared (the table checks this too). */
export function columnsOf(terms: AccessTerms): TermColumns {
  return {
    accessKind: terms.kind,
    accessUntil: terms.kind === 'UNTIL_DATE' ? terms.until : null,
    accessDays: terms.kind === 'DAYS' ? terms.days : null,
  };
}
