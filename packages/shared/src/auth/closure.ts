import { z } from 'zod';
import { PASSWORD_MAX_LENGTH } from './auth.schemas.js';

/** Days a closed account can come back by signing in; after them its details are erased (D124). */
export const ACCOUNT_CLOSURE_DAYS = 30;

/** Stands where a person's name was once their account is erased. */
export const ERASED_NAME = 'حساب محذوف';

export const closeAccountRequestSchema = z.object({
  password: z.string().min(1, 'REQUIRED').max(PASSWORD_MAX_LENGTH, 'TOO_LONG'),
});
export type CloseAccountRequest = z.input<typeof closeAccountRequestSchema>;

/** Also added to `AUTH_ACCOUNT_CLOSED`. */
export interface AccountClosure {
  /** From when the details are erased, if nobody signs in before. */
  erasedAfter: string;
}

export function erasedAfter(closedAt: Date): Date {
  return new Date(closedAt.getTime() + ACCOUNT_CLOSURE_DAYS * 86_400_000);
}
