import { z } from 'zod';
import type { DeviceSummary } from '../auth/auth.schemas.js';
import { identifierSchema } from '../auth/identifier.js';

// Contracts of the Super Admin API (M0.5).

export const adminTotpSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'INVALID'),
});

/** An account by its email or mobile number, to see the devices on it (D20). */
export const adminAccountSchema = z.object({ identifier: identifierSchema });

export interface AdminAccount {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  devices: DeviceSummary[];
}

/** Whether the signed-in user is a Super Admin and has passed TOTP on this device. */
export interface AdminSession {
  isAdmin: boolean;
  mfaVerified: boolean;
  /** When the TOTP verification of this session lapses. */
  mfaExpiresAt: string | null;
}
