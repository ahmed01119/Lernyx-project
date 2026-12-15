import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@edu/shared';
import { COMMON_PASSWORDS } from './common-passwords.js';

export type PasswordProblem = 'PASSWORD_TOO_SHORT' | 'TOO_LONG' | 'PASSWORD_TOO_COMMON';

/**
 * D63: at least 8 characters, not a well-known password and not the user's own phone/email.
 * No composition rules (they annoy students without adding much security).
 */
export function checkPassword(
  password: string,
  identifiers: string[] = [],
): PasswordProblem | null {
  if (password.length < PASSWORD_MIN_LENGTH) return 'PASSWORD_TOO_SHORT';
  if (password.length > PASSWORD_MAX_LENGTH) return 'TOO_LONG';
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return 'PASSWORD_TOO_COMMON';
  // Repeated single character, e.g. "aaaaaaaa".
  if (new Set(lower).size === 1) return 'PASSWORD_TOO_COMMON';
  for (const id of identifiers) {
    const local = id.toLowerCase().replace(/^\+20/, '0').split('@')[0] ?? '';
    if (local.length >= 6 && lower.includes(local)) return 'PASSWORD_TOO_COMMON';
  }
  return null;
}
