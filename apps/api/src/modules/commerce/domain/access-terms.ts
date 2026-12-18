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

/** The terms as columns, with the unused ones cleared (the table checks this too). */
export function columnsOf(terms: AccessTerms): TermColumns {
  return {
    accessKind: terms.kind,
    accessUntil: terms.kind === 'UNTIL_DATE' ? terms.until : null,
    accessDays: terms.kind === 'DAYS' ? terms.days : null,
  };
}
