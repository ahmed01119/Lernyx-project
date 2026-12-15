import { randomInt } from 'node:crypto';

// OTP rules (section 10.1, D63).
export const OTP_TTL_SECONDS = 5 * 60;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
export const OTP_DAILY_LIMIT_PER_DESTINATION = 5;
export const OTP_DAILY_LIMIT_PER_IP = 20;

/** Uniformly random 6-digit code (leading zeros allowed). */
export function generateOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** "+201012345678" → "+2010******78", "sara@gmail.com" → "s***@gmail.com". */
export function maskDestination(destination: string): string {
  if (destination.includes('@')) {
    const [local = '', domain = ''] = destination.split('@');
    return `${local.charAt(0)}***@${domain}`;
  }
  return (
    destination.slice(0, 5) +
    '*'.repeat(Math.max(destination.length - 7, 0)) +
    destination.slice(-2)
  );
}
