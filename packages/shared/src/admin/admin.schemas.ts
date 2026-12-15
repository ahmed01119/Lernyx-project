import { z } from 'zod';

// Contracts of the Super Admin API (M0.5).

export const adminTotpSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'INVALID'),
});

/** Whether the signed-in user is a Super Admin and has passed TOTP on this device. */
export interface AdminSession {
  isAdmin: boolean;
  mfaVerified: boolean;
  /** When the TOTP verification of this session lapses. */
  mfaExpiresAt: string | null;
}
