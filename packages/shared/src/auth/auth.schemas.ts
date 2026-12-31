import { z } from 'zod';
import { localeSchema } from '../i18n/locale.js';
import { identifierSchema } from './identifier.js';

// Request and response contracts of the authentication API (section 10.1, D63).
// Validation messages are field error codes (FIELD_ERROR_CODES), translated by the web app.

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const OTP_LENGTH = 6;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, 'PASSWORD_TOO_SHORT')
  .max(PASSWORD_MAX_LENGTH, 'TOO_LONG');

export const devicePlatformSchema = z.enum(['WEB', 'ANDROID', 'IOS']);
export type DevicePlatform = z.infer<typeof devicePlatformSchema>;

/**
 * The device making the request. `id` is a random value the client generates on first launch
 * and keeps in local storage (web) or secure storage (mobile) (section 10.2).
 */
export const deviceSchema = z.object({
  id: z.string().min(16, 'INVALID').max(128, 'INVALID'),
  platform: devicePlatformSchema,
  // Human-readable label shown in device lists, e.g. "Chrome on Windows".
  label: z.string().trim().min(1, 'REQUIRED').max(100, 'TOO_LONG'),
});
export type DeviceInfo = z.infer<typeof deviceSchema>;

const otpCodeSchema = z.string().regex(/^\d{6}$/, 'INVALID');

export const accountTypeSchema = z.enum(['STUDENT', 'TEACHER', 'PARENT']);

export const registerRequestSchema = z
  .object({
    fullName: z.string().trim().min(3, 'TOO_SHORT').max(100, 'TOO_LONG'),
    identifier: identifierSchema,
    password: passwordSchema,
    locale: localeSchema,
    acceptTerms: z.literal(true, 'TERMS_NOT_ACCEPTED'),
    device: deviceSchema,
    // Teachers sign up with an email (D65); they apply for their workspace after verifying it.
    accountType: accountTypeSchema.default('STUDENT'),
  })
  .refine((r) => r.accountType !== 'TEACHER' || r.identifier.kind === 'email', {
    path: ['identifier'],
    message: 'EMAIL_REQUIRED',
  });
export type RegisterRequest = z.input<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  identifier: identifierSchema,
  password: z.string().min(1, 'REQUIRED').max(PASSWORD_MAX_LENGTH, 'TOO_LONG'),
  device: deviceSchema,
  /** The account was closed by its owner, who now wants it back (M11.2). */
  restore: z.boolean().default(false),
});
export type LoginRequest = z.input<typeof loginRequestSchema>;

export const verifyOtpRequestSchema = z.object({
  verificationId: z.uuid('INVALID'),
  code: otpCodeSchema,
  device: deviceSchema,
});
export type VerifyOtpRequest = z.input<typeof verifyOtpRequestSchema>;

export const resendOtpRequestSchema = z.object({
  verificationId: z.uuid('INVALID'),
});

export const forgotPasswordRequestSchema = z.object({
  identifier: identifierSchema,
});

export const resetPasswordRequestSchema = z.object({
  verificationId: z.uuid('INVALID'),
  code: otpCodeSchema,
  newPassword: passwordSchema,
});

/** Mobile apps send the refresh token in the body; the web app uses the httpOnly cookie. */
export const refreshRequestSchema = z.object({
  refreshToken: z.string().max(200).optional(),
});

export const addIdentifierRequestSchema = z.object({
  identifier: identifierSchema,
});

export const confirmIdentifierRequestSchema = z.object({
  verificationId: z.uuid('INVALID'),
  code: otpCodeSchema,
});

// ---- Responses ----

/** An OTP was sent; the client shows the code screen. */
export interface OtpChallenge {
  verificationId: string;
  channel: 'WHATSAPP' | 'EMAIL';
  /** Partly hidden destination, e.g. "+2010******78" or "s***@gmail.com". */
  destination: string;
  expiresAt: string;
  resendAvailableAt: string;
}

export interface CurrentUser {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  phoneVerified: boolean;
  emailVerified: boolean;
  locale: 'ar' | 'en';
  roles: ('STUDENT' | 'PARENT' | 'TEACHER' | 'ASSISTANT' | 'PLATFORM_ADMIN')[];
}

export type AuthResult =
  | {
      status: 'AUTHENTICATED';
      accessToken: string;
      accessTokenExpiresAt: string;
      /** Only for mobile clients; the web app receives it as an httpOnly cookie. */
      refreshToken?: string;
      user: CurrentUser;
    }
  | { status: 'OTP_REQUIRED'; reason: 'VERIFY_ACCOUNT' | 'NEW_DEVICE'; challenge: OtpChallenge };

export interface DeviceSummary {
  id: string;
  platform: DevicePlatform;
  label: string;
  registeredAt: string;
  lastSeenAt: string;
  current: boolean;
}
