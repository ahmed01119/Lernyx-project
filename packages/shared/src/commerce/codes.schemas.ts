import { z } from 'zod';
import { type AccessTarget, accessTargetSchema, type SaleTarget } from './access.schemas.js';
import { type AccessTerms, accessTermsSchema } from './pricing.schemas.js';

// Prepaid access codes (D8, M2.2). A teacher makes a batch of codes for a course or book and sells
// them (printed cards at a centre, messages); a student types one in to get access (M2.2b). Codes
// are stored as a keyed hash for lookup and an encrypted copy for printing again (section 14).

/** Letters and digits a code is made of: no 0/O, 1/I/L, so a printed code reads one way only. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
/** Characters in a code, shown in groups of four: `ABCD-EFGH-JKMN`. */
export const CODE_LENGTH = 12;
/** Most codes in one batch. */
export const CODE_BATCH_MAX = 500;
/** Longest batch name ("Haram centre, December"). */
export const CODE_LABEL_MAX = 80;
/** Batches listed at once, newest first. */
export const CODE_BATCH_LIST_MAX = 200;

/**
 * A code as typed: groups, spaces and case do not matter, nor the letters that look like digits
 * (O read as 0 is not in the alphabet, so it is refused rather than guessed). Null when it cannot
 * be a code.
 */
export function normalizeCode(input: string, length = CODE_LENGTH): string | null {
  const plain = input
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)) // an Arabic keyboard's digits
    .toUpperCase()
    .replace(/[\s-]/g, '');
  if (plain.length !== length) return null;
  for (const ch of plain) if (!CODE_ALPHABET.includes(ch)) return null;
  return plain;
}

/** A code as printed: `ABCD-EFGH-JKMN`. */
export function formatCode(plain: string): string {
  return plain.match(/.{1,4}/g)?.join('-') ?? plain;
}

/** Wrong codes one account, or one device, may try before waiting (section 14). */
export const REDEEM_TRIES = 5;
export const REDEEM_WINDOW_MINUTES = 15;

/** A code as a student types it; it reaches the handler normalized. */
export const redeemCodeSchema = z.object({
  code: z
    .string()
    .max(64, 'INVALID_CODE')
    .transform((value, ctx) => {
      const plain = normalizeCode(value);
      if (plain) return plain;
      ctx.addIssue({ code: 'custom', message: value.trim() ? 'INVALID_CODE' : 'REQUIRED' });
      return z.NEVER;
    }),
});

/** What a code opened for the student (M2.2b). */
export interface RedeemResult {
  /** A gift may be a bundle (M8.4). */
  target: SaleTarget & { title: string };
  teacher: { slug: string; name: string };
  /** Last day of access; null: it never ends. For a bundle, see `items`. */
  endsOn: string | null;
  /** What a bundle opened, each with its last day; empty for a course or a book. */
  items: (AccessTarget & { title: string; endsOn: string | null })[];
  /** True when the student already had access and the code made it longer. */
  extended: boolean;
}

export const createCodeBatchSchema = z.object({
  target: accessTargetSchema,
  count: z.number('INVALID').int('INVALID').min(1, 'TOO_LOW').max(CODE_BATCH_MAX, 'TOO_HIGH'),
  label: z.string().trim().min(1, 'REQUIRED').max(CODE_LABEL_MAX, 'TOO_LONG'),
  /** How long access lasts from the day a student uses the code. */
  access: accessTermsSchema,
  /** Last day a code can be used, on Egypt's calendar; null: no limit. */
  redeemBy: z.iso.date('INVALID').nullable(),
});

export const versionOnlySchema = z.object({ version: z.number().int().min(1) });

export const CODE_STATES = ['AVAILABLE', 'REDEEMED', 'DISABLED'] as const;
export type CodeState = (typeof CODE_STATES)[number];

/** A batch with its counts, for the codes page. */
export interface CodeBatch {
  id: string;
  target: { kind: 'COURSE' | 'BOOK'; id: string; title: string };
  label: string;
  access: AccessTerms;
  redeemBy: string | null;
  /** True once its last day to use has passed. */
  expired: boolean;
  count: number;
  redeemed: number;
  disabled: number;
  available: number;
  createdBy: string | null;
  createdAt: string;
  version: number;
}

/** One code in a batch, without the code itself (only its last four characters). */
export interface AccessCodeItem {
  id: string;
  tail: string;
  state: CodeState;
  redeemedBy: { id: string; fullName: string } | null;
  redeemedAt: string | null;
  version: number;
}

export interface CodeBatchDetail extends CodeBatch {
  codes: AccessCodeItem[];
}

/** The codes of a batch in full, for printing or a file (`commerce.code.export`, audited). */
export interface CodeExport {
  batch: CodeBatch;
  codes: { code: string; state: CodeState }[];
}
