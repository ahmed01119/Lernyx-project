import { sql } from 'drizzle-orm';
import {
  check,
  index,
  inet,
  integer,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz } from '../../../database/columns.js';
import { gradeLevels } from '../../taxonomy/infrastructure/taxonomy.schema.js';

// Identity tables (section 8.2 "Identity & access", section 10). Not workspace-owned, so no RLS:
// access is limited by the application (a user only ever reads their own rows).

export const userStatus = pgEnum('user_status', ['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED']);
export const localeEnum = pgEnum('locale', ['ar', 'en']);

export const users = pgTable(
  'users',
  {
    id: primaryId(),
    fullName: text().notNull(),
    // E.164, Egyptian mobiles at launch.
    phone: text(),
    // Lower-cased.
    email: text(),
    phoneVerifiedAt: timestamptz(),
    emailVerifiedAt: timestamptz(),
    // Argon2id, PHC string format.
    passwordHash: text().notNull(),
    preferredLocale: localeEnum().notNull().default('ar'),
    status: userStatus().notNull().default('PENDING_VERIFICATION'),
    // Closed by its owner (M11.2): signs nobody in, and is erased 30 days later unless they return.
    closedAt: timestamptz(),
    deletedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    // Each identifier belongs to one live account; deleted (anonymised) accounts free it.
    uniqueIndex('users_phone_unique')
      .on(t.phone)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('users_email_unique')
      .on(t.email)
      .where(sql`${t.deletedAt} is null`),
    check(
      'users_has_identifier',
      sql`${t.phone} is not null or ${t.email} is not null or ${t.deletedAt} is not null`,
    ),
    index('users_closed')
      .on(t.closedAt)
      .where(sql`${t.closedAt} is not null and ${t.deletedAt} is null`),
  ],
);

/** 1:1 with users. The student picks their grade after signing up (M0.5). */
export const studentProfiles = pgTable(
  'student_profiles',
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: 'restrict' }),
    gradeLevelId: uuid().references(() => gradeLevels.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    index('student_profiles_grade')
      .on(t.gradeLevelId)
      .where(sql`${t.gradeLevelId} is not null`),
  ],
);

/**
 * 1:1 with users: accounts that sign up as a parent, or follow a child (M6.1, D107). The links
 * themselves belong to the family module.
 */
export const parentProfiles = pgTable('parent_profiles', {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: 'restrict' }),
  ...timestamps,
});

export const consentDocument = pgEnum('consent_document', ['TERMS', 'PRIVACY']);

/** Which version of the terms / privacy policy a user accepted, and when (section 14.3). */
export const userConsents = pgTable(
  'user_consents',
  {
    id: primaryId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    document: consentDocument().notNull(),
    version: text().notNull(),
    acceptedAt: timestamptz().notNull().defaultNow(),
    ip: inet(),
  },
  (t) => [index().on(t.userId)],
);

export const otpPurpose = pgEnum('otp_purpose', [
  'VERIFY_ACCOUNT',
  'NEW_DEVICE',
  'PASSWORD_RESET',
  'ADD_IDENTIFIER',
]);
export const otpChannel = pgEnum('otp_channel', ['WHATSAPP', 'EMAIL']);

/** One-time codes. Only an HMAC of the code is stored (section 10.1). */
export const otpCodes = pgTable(
  'otp_codes',
  {
    id: primaryId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: otpPurpose().notNull(),
    channel: otpChannel().notNull(),
    // Phone (E.164) or email the code was sent to.
    destination: text().notNull(),
    codeHash: text().notNull(),
    attempts: integer().notNull().default(0),
    expiresAt: timestamptz().notNull(),
    consumedAt: timestamptz(),
    // The device that asked for the code; it must be the one that submits it.
    deviceKeyHash: text(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [index().on(t.userId, t.purpose, t.createdAt.desc())],
);

export const devicePlatform = pgEnum('device_platform', ['WEB', 'ANDROID', 'IOS']);

/** Registered devices (D19: max 4 for students). Removal is soft so history stays auditable. */
export const userDevices = pgTable(
  'user_devices',
  {
    id: primaryId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    // SHA-256 of the client-generated device id.
    deviceKeyHash: text().notNull(),
    platform: devicePlatform().notNull(),
    label: text().notNull(),
    lastSeenAt: timestamptz().notNull().defaultNow(),
    removedAt: timestamptz(),
    removedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('user_devices_active_unique')
      .on(t.userId, t.deviceKeyHash)
      .where(sql`${t.removedAt} is null`),
    index('user_devices_removed_by')
      .on(t.removedByUserId)
      .where(sql`${t.removedByUserId} is not null`),
  ],
);

export const sessionRevokeReason = pgEnum('session_revoke_reason', [
  'LOGOUT',
  'REUSE_DETECTED',
  'PASSWORD_RESET',
  'DEVICE_REMOVED',
  'ACCOUNT_CLOSED',
]);

/**
 * Refresh sessions, one per signed-in device. The refresh token is `<session id>.<secret>`;
 * only a hash of the current secret is stored and it changes on every refresh (rotation).
 */
export const userSessions = pgTable(
  'user_sessions',
  {
    id: primaryId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    deviceId: uuid()
      .notNull()
      .references(() => userDevices.id, { onDelete: 'restrict' }),
    refreshTokenHash: text().notNull(),
    // The secret replaced by the last rotation: presenting it again means the token was copied.
    previousTokenHash: text(),
    rotatedAt: timestamptz(),
    // Sliding: pushed forward on every refresh.
    expiresAt: timestamptz().notNull(),
    lastUsedAt: timestamptz().notNull().defaultNow(),
    revokedAt: timestamptz(),
    revokeReason: sessionRevokeReason(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index('user_sessions_active_by_user')
      .on(t.userId)
      .where(sql`${t.revokedAt} is null`),
    index().on(t.deviceId),
  ],
);

/**
 * Super Admins (D51 AU3). Created only from the command line (`pnpm admin:create`), which also
 * generates the TOTP key; there is no endpoint that grants admin rights or changes the key.
 */
export const platformAdmins = pgTable('platform_admins', {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: 'restrict' }),
  // Base32 TOTP key, encrypted with DATA_ENCRYPTION_KEY (SecretBox).
  totpSecret: text().notNull(),
  // Last accepted 30-second step: a code is never accepted twice.
  totpLastStep: integer(),
  disabledAt: timestamptz(),
  ...timestamps,
});

export type UserRow = typeof users.$inferSelect;
export type PlatformAdminRow = typeof platformAdmins.$inferSelect;
export type OtpRow = typeof otpCodes.$inferSelect;
export type DeviceRow = typeof userDevices.$inferSelect;
export type SessionRow = typeof userSessions.$inferSelect;
