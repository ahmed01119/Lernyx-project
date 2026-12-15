import { z } from 'zod';

// Phone numbers: Egyptian mobiles only at launch (section 14.1, OTP abuse). Stored in E.164 (+201XXXXXXXXX).
// Egyptian mobile prefixes: 010 (Vodafone), 011 (Etisalat), 012 (Orange), 015 (WE).
const EGYPT_MOBILE_E164 = /^\+201[0125]\d{8}$/;

/** Converts Arabic-Indic (٠-٩) and Eastern Arabic-Indic (۰-۹) digits to ASCII digits. */
export function toAsciiDigits(value: string): string {
  return value
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

/**
 * Normalizes how Egyptians usually type a mobile number (01012345678, +20 101 234 5678,
 * 00201012345678, Arabic digits, …) to E.164, or returns null if it is not an Egyptian mobile.
 */
export function normalizeEgyptianMobile(input: string): string | null {
  let digits = toAsciiDigits(input).replace(/[\s\-().]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('0')) digits = `20${digits.slice(1)}`;
  const e164 = `+${digits}`;
  return EGYPT_MOBILE_E164.test(e164) ? e164 : null;
}

export type Identifier = { kind: 'phone'; value: string } | { kind: 'email'; value: string };

/** An email (contains "@") or an Egyptian mobile number. */
export function parseIdentifier(input: string): Identifier | null {
  const trimmed = input.trim();
  if (trimmed.includes('@')) {
    const email = trimmed.toLowerCase();
    return z.email().safeParse(email).success ? { kind: 'email', value: email } : null;
  }
  const phone = normalizeEgyptianMobile(trimmed);
  return phone ? { kind: 'phone', value: phone } : null;
}

/** Validates and normalizes a login identifier. The error message is the field error code. */
export const identifierSchema = z
  .string()
  .max(254)
  .transform((value, ctx) => {
    const parsed = parseIdentifier(value);
    if (!parsed) {
      ctx.addIssue({ code: 'custom', message: 'INVALID_IDENTIFIER' });
      return z.NEVER;
    }
    return parsed;
  });
