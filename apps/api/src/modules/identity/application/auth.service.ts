import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type {
  AuthResult,
  CurrentUser,
  DeviceInfo,
  DeviceSummary,
  Identifier,
  OtpChallenge,
} from '@edu/shared';
import { type AccountClosure, erasedAfter, parseIdentifier, POLICY_VERSION } from '@edu/shared';
import { Notifier } from '../../notifications/application/notifier.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { isUniqueViolation } from '../../../database/errors.js';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import {
  accountKindFrom,
  deviceLimitFor,
  sessionLifetimeFor,
  type AccountKind,
} from '../domain/account-policy.js';
import {
  generateOtpCode,
  maskDestination,
  OTP_DAILY_LIMIT_PER_DESTINATION,
  OTP_DAILY_LIMIT_PER_IP,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_SECONDS,
  OTP_TTL_SECONDS,
} from '../domain/otp-policy.js';
import { checkPassword } from '../domain/password-policy.js';
import { IdentityRepository } from '../infrastructure/identity.repository.js';
import type { DeviceRow, OtpRow, UserRow } from '../infrastructure/identity.schema.js';
import { PasswordHasher } from '../infrastructure/password-hasher.js';
import { hmac, randomToken, safeEqual, sha256 } from '../infrastructure/secrets.js';
import { TokenService } from '../infrastructure/token.service.js';
import { OTP_SENDER, type OtpSender } from './otp-sender.port.js';
import { STAFF_ROLES_LOOKUP, type StaffRolesLookup } from './staff-roles.port.js';

const DAY = 24 * 60 * 60;
const LIMITS = {
  otpCooldown: {
    name: 'otp-cooldown',
    limit: 1,
    windowSeconds: OTP_RESEND_COOLDOWN_SECONDS,
    code: 'AUTH_OTP_RESEND_TOO_SOON',
  },
  otpPerDestination: {
    name: 'otp-destination',
    limit: OTP_DAILY_LIMIT_PER_DESTINATION,
    windowSeconds: DAY,
  },
  otpPerIp: { name: 'otp-ip', limit: OTP_DAILY_LIMIT_PER_IP, windowSeconds: DAY },
  loginPerIdentifier: { name: 'login-identifier', limit: 10, windowSeconds: 15 * 60 },
  loginPerIp: { name: 'login-ip', limit: 50, windowSeconds: 15 * 60 },
  passwordPerUser: { name: 'confirm-password', limit: 5, windowSeconds: 15 * 60 },
  otpVerifyPerIp: { name: 'otp-verify-ip', limit: 30, windowSeconds: 15 * 60 },
} satisfies Record<string, RateLimit>;

/** Two tabs refreshing at once present the same old token; within this window it is not theft. */
const REFRESH_GRACE_MS = 10_000;

export interface IssuedSession {
  accessToken: string;
  accessTokenExpiresAt: Date;
  /** `<session id>.<secret>`; sent as a cookie (web) or in the body (mobile). */
  refreshToken: string;
  refreshTokenExpiresAt: Date;
  user: CurrentUser;
}

export type AuthOutcome =
  | { status: 'AUTHENTICATED'; session: IssuedSession }
  | Extract<AuthResult, { status: 'OTP_REQUIRED' }>;

type Checked<T> = { ok: true; value: T } | { ok: false; error: AppError };
const fail = (error: AppError): { ok: false; error: AppError } => ({ ok: false, error });

const identifierTaken = () =>
  new AppError('AUTH_IDENTIFIER_TAKEN', HttpStatus.CONFLICT, {
    errors: [{ field: 'identifier', code: 'TAKEN' }],
  });

const invalidCredentials = () => new AppError('AUTH_INVALID_CREDENTIALS', HttpStatus.UNAUTHORIZED);

function passwordError(problem: string, field: string): AppError {
  return new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
    errors: [{ field, code: problem }],
  });
}

const closure = (closedAt: Date): AccountClosure => ({
  erasedAfter: erasedAfter(closedAt).toISOString(),
});

export function toCurrentUser(user: UserRow, kind: AccountKind): CurrentUser {
  return {
    id: user.id,
    fullName: user.fullName,
    phone: user.phone,
    email: user.email,
    phoneVerified: user.phoneVerifiedAt !== null,
    emailVerified: user.emailVerifiedAt !== null,
    locale: user.preferredLocale,
    roles: kind.roles,
  };
}

/**
 * Sign-up, sign-in, device registration, sessions and password reset (section 10.1, 10.2, D63).
 * OTP messages are sent only after the transaction that created them has committed.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: IdentityRepository,
    private readonly hasher: PasswordHasher,
    private readonly tokens: TokenService,
    private readonly rateLimiter: RateLimiter,
    private readonly audit: AuditLogWriter,
    @Inject(OTP_SENDER) private readonly otpSender: OtpSender,
    @Inject(STAFF_ROLES_LOOKUP) private readonly staffRoles: StaffRolesLookup,
    @Inject(ENV) private readonly env: Env,
    private readonly notifier: Notifier,
  ) {}

  // ---------------------------------------------------------------- sign-up

  async register(input: {
    fullName: string;
    identifier: Identifier;
    password: string;
    locale: 'ar' | 'en';
    device: DeviceInfo;
    accountType: 'STUDENT' | 'TEACHER' | 'PARENT';
  }): Promise<AuthOutcome> {
    const problem = checkPassword(input.password, [input.identifier.value]);
    if (problem) throw passwordError(problem, 'password');
    // Answer "already registered" before spending the caller's OTP quota on it.
    const known = await this.database.transaction((tx) =>
      this.repo.findUserByIdentifier(tx, input.identifier),
    );
    if (known && known.status !== 'PENDING_VERIFICATION') throw identifierTaken();
    const passwordHash = await this.hasher.hash(input.password);
    await this.limitOtp(input.identifier.value, 'VERIFY_ACCOUNT');

    const { otp, code, user } = await this.database
      .transaction(async (tx) => {
        const existing = await this.repo.findUserByIdentifier(tx, input.identifier);
        if (existing && existing.status !== 'PENDING_VERIFICATION') throw identifierTaken();
        const data = {
          fullName: input.fullName,
          passwordHash,
          locale: input.locale,
          accountType: input.accountType,
        };
        const user = existing
          ? await this.repo.resetPendingUser(tx, existing.id, data)
          : await this.repo.insertUser(tx, {
              ...data,
              identifier: input.identifier,
            });
        if (!existing) {
          await this.repo.recordConsents(tx, user.id, POLICY_VERSION, this.ip());
          await this.audit.record(tx, {
            action: 'user.register',
            entityType: 'user',
            entityId: user.id,
            actorUserId: user.id,
          });
        }
        const issued = await this.createOtp(
          tx,
          user,
          'VERIFY_ACCOUNT',
          input.identifier.value,
          sha256(input.device.id),
        );
        return { ...issued, user };
      })
      .catch((error: unknown) => {
        // Two sign-ups with the same identifier at the same moment: the unique index decides.
        if (isUniqueViolation(error))
          throw new AppError('AUTH_IDENTIFIER_TAKEN', HttpStatus.CONFLICT);
        throw error;
      });

    await this.deliver(otp, code, user.preferredLocale);
    return { status: 'OTP_REQUIRED', reason: 'VERIFY_ACCOUNT', challenge: this.challenge(otp) };
  }

  // ---------------------------------------------------------------- sign-in

  async login(input: {
    identifier: Identifier;
    password: string;
    device: DeviceInfo;
    restore?: boolean;
  }): Promise<AuthOutcome> {
    await this.rateLimiter.hit(LIMITS.loginPerIp, this.ip());
    await this.rateLimiter.hit(LIMITS.loginPerIdentifier, input.identifier.value);

    const user = await this.database.transaction((tx) =>
      this.repo.findUserByIdentifier(tx, input.identifier),
    );
    if (!user) {
      await this.hasher.verifyDummy(input.password);
      throw invalidCredentials();
    }
    if (!(await this.hasher.verify(input.password, user.passwordHash))) throw invalidCredentials();
    if (user.status === 'SUSPENDED')
      throw new AppError('AUTH_ACCOUNT_SUSPENDED', HttpStatus.FORBIDDEN);
    // Closed by its owner: they are asked first, so signing in by habit does not undo it.
    if (user.closedAt && !input.restore) {
      throw new AppError('AUTH_ACCOUNT_CLOSED', HttpStatus.FORBIDDEN, {
        extensions: { ...closure(user.closedAt) },
      });
    }
    await this.rateLimiter.reset(LIMITS.loginPerIdentifier, input.identifier.value);

    const keyHash = sha256(input.device.id);

    // Signed up but never entered the code: send a fresh verification code.
    if (user.status === 'PENDING_VERIFICATION') {
      const destination = (user.phone ?? user.email)!;
      await this.limitOtp(destination, 'VERIFY_ACCOUNT');
      const { otp, code } = await this.database.transaction((tx) =>
        this.createOtp(tx, user, 'VERIFY_ACCOUNT', destination, keyHash),
      );
      await this.deliver(otp, code, user.preferredLocale);
      return { status: 'OTP_REQUIRED', reason: 'VERIFY_ACCOUNT', challenge: this.challenge(otp) };
    }

    const session = await this.database.transaction(async (tx) => {
      const device = await this.repo.findActiveDevice(tx, user.id, keyHash);
      if (device) {
        await this.repo.touchDevice(tx, device.id, input.device.label);
        await this.reopen(tx, user.id);
        return this.startSession(tx, user, device.id);
      }
      // New device: refuse before sending a code if the limit is already reached (saves a message).
      await this.assertDeviceSlot(tx, user.id);
      return null;
    });
    if (session) return { status: 'AUTHENTICATED', session };

    // Known identifier → a new device must be confirmed on a verified channel (W1).
    const destination = (user.phoneVerifiedAt ? user.phone : user.email)!;
    await this.limitOtp(destination, 'NEW_DEVICE');
    const { otp, code, fixed } = await this.database.transaction((tx) =>
      this.createOtp(tx, user, 'NEW_DEVICE', destination, keyHash),
    );
    if (!fixed) await this.deliver(otp, code, user.preferredLocale);
    return { status: 'OTP_REQUIRED', reason: 'NEW_DEVICE', challenge: this.challenge(otp) };
  }

  /** Confirms a sign-up or a new device with the code, registers the device and signs in. */
  async verifyOtp(input: {
    verificationId: string;
    code: string;
    device: DeviceInfo;
  }): Promise<IssuedSession> {
    await this.rateLimiter.hit(LIMITS.otpVerifyPerIp, this.ip());
    const keyHash = sha256(input.device.id);

    const result = await this.database.transaction(async (tx): Promise<Checked<IssuedSession>> => {
      const checked = await this.checkOtp(tx, input.verificationId, input.code, [
        'VERIFY_ACCOUNT',
        'NEW_DEVICE',
      ]);
      if (!checked.ok) return checked;
      const otp = checked.value;
      if (otp.deviceKeyHash !== keyHash)
        return fail(new AppError('AUTH_DEVICE_MISMATCH', HttpStatus.FORBIDDEN));

      // Row lock: two devices confirming at the same moment cannot both take the last slot.
      const user = await this.repo.findUserById(tx, otp.userId, true);
      if (!user || user.status === 'SUSPENDED') return fail(invalidCredentials());

      if (otp.purpose === 'VERIFY_ACCOUNT')
        await this.repo.markIdentifierVerified(tx, user, otp.destination);
      // Only asking for the account back sends this code while it is closed.
      else await this.reopen(tx, user.id);
      const device = await this.registerDevice(
        tx,
        user.id,
        input.device,
        keyHash,
        otp.purpose === 'NEW_DEVICE',
      );
      await this.repo.consumeOtp(tx, otp.id);
      if (otp.purpose === 'NEW_DEVICE' && (await this.isReviewer(tx, user))) {
        await this.audit.record(tx, {
          action: 'auth.review_code.use',
          entityType: 'user',
          entityId: user.id,
          actorUserId: user.id,
        });
      }

      const fresh = (await this.repo.findUserById(tx, user.id))!;
      return { ok: true, value: await this.startSession(tx, fresh, device.id) };
    });
    if (!result.ok) throw result.error;
    return result.value;
  }

  async resendOtp(verificationId: string): Promise<OtpChallenge> {
    const previous = await this.database.transaction((tx) =>
      this.repo.findOtpForUpdate(tx, verificationId),
    );
    if (!previous || previous.consumedAt)
      throw new AppError('AUTH_OTP_EXPIRED', HttpStatus.UNPROCESSABLE_ENTITY);
    await this.limitOtp(previous.destination, previous.purpose);

    const { otp, code, fixed, user } = await this.database.transaction(async (tx) => {
      const old = await this.repo.findOtpForUpdate(tx, verificationId);
      if (!old || old.consumedAt)
        throw new AppError('AUTH_OTP_EXPIRED', HttpStatus.UNPROCESSABLE_ENTITY);
      await this.repo.consumeOtp(tx, old.id);
      const user = (await this.repo.findUserById(tx, old.userId))!;
      const issued = await this.createOtp(
        tx,
        user,
        old.purpose,
        old.destination,
        old.deviceKeyHash,
      );
      return { ...issued, user };
    });
    if (!fixed) await this.deliver(otp, code, user.preferredLocale);
    return this.challenge(otp);
  }

  // ---------------------------------------------------------------- sessions

  /** Rotates the refresh token. Presenting an already-rotated token revokes the session (theft). */
  async refresh(refreshToken: string): Promise<IssuedSession> {
    const parsed = this.parseRefreshToken(refreshToken);
    if (!parsed) throw new AppError('AUTH_SESSION_EXPIRED', HttpStatus.UNAUTHORIZED);

    const result = await this.database.transaction(async (tx): Promise<Checked<IssuedSession>> => {
      const session = await this.repo.findSessionForUpdate(tx, parsed.sessionId);
      if (!session || session.expiresAt.getTime() < Date.now()) {
        return fail(new AppError('AUTH_SESSION_EXPIRED', HttpStatus.UNAUTHORIZED));
      }
      if (session.revokedAt)
        return fail(new AppError('AUTH_SESSION_REVOKED', HttpStatus.UNAUTHORIZED));

      const presented = sha256(parsed.secret);
      if (!safeEqual(presented, session.refreshTokenHash)) {
        const recentlyRotated =
          session.previousTokenHash !== null &&
          safeEqual(presented, session.previousTokenHash) &&
          session.rotatedAt !== null &&
          Date.now() - session.rotatedAt.getTime() < REFRESH_GRACE_MS;
        if (recentlyRotated)
          return fail(new AppError('AUTH_REFRESH_STALE', HttpStatus.UNAUTHORIZED));
        // An old token came back after the grace window: someone copied it. End the session.
        await this.repo.revokeSession(tx, session.id, 'REUSE_DETECTED');
        await this.audit.record(tx, {
          action: 'auth.session.reuse_detected',
          entityType: 'user_session',
          entityId: session.id,
          actorUserId: session.userId,
        });
        return fail(new AppError('AUTH_SESSION_REVOKED', HttpStatus.UNAUTHORIZED));
      }

      const user = await this.repo.findUserById(tx, session.userId);
      const device = await this.repo.findDeviceById(tx, session.deviceId);
      if (!user || user.status !== 'ACTIVE' || user.closedAt || !device || device.removedAt) {
        await this.repo.revokeSession(tx, session.id, 'DEVICE_REMOVED');
        return fail(new AppError('AUTH_SESSION_REVOKED', HttpStatus.UNAUTHORIZED));
      }

      const kind = await this.accountKind(tx, user.id);
      const secret = randomToken();
      const expiresAt = new Date(Date.now() + sessionLifetimeFor(kind) * 1000);
      await this.repo.rotateSession(tx, session, sha256(secret), expiresAt);
      await this.repo.touchDevice(tx, device.id, device.label);
      return { ok: true, value: await this.issue(user, kind, session.id, secret, expiresAt) };
    });
    if (!result.ok) throw result.error;
    return result.value;
  }

  /** Ends the session of this refresh token. Always succeeds, even for an unknown token. */
  async logout(refreshToken: string | undefined): Promise<void> {
    const parsed = refreshToken ? this.parseRefreshToken(refreshToken) : null;
    if (!parsed) return;
    await this.database.transaction(async (tx) => {
      const session = await this.repo.findSessionForUpdate(tx, parsed.sessionId);
      if (session && safeEqual(sha256(parsed.secret), session.refreshTokenHash)) {
        await this.repo.revokeSession(tx, session.id, 'LOGOUT');
      }
    });
  }

  // ---------------------------------------------------------------- password reset

  async forgotPassword(identifier: Identifier): Promise<OtpChallenge> {
    const user = await this.database.transaction((tx) =>
      this.repo.findUserByIdentifier(tx, identifier),
    );
    const verified = identifier.kind === 'phone' ? user?.phoneVerifiedAt : user?.emailVerifiedAt;
    if (!user || user.status !== 'ACTIVE' || !verified) {
      throw new AppError('AUTH_ACCOUNT_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    await this.limitOtp(identifier.value, 'PASSWORD_RESET');
    const { otp, code } = await this.database.transaction((tx) =>
      this.createOtp(tx, user, 'PASSWORD_RESET', identifier.value, null),
    );
    await this.deliver(otp, code, user.preferredLocale);
    return this.challenge(otp);
  }

  /** Sets a new password and signs out every device (section 10.1). */
  async resetPassword(input: {
    verificationId: string;
    code: string;
    newPassword: string;
  }): Promise<void> {
    await this.rateLimiter.hit(LIMITS.otpVerifyPerIp, this.ip());
    const generic = checkPassword(input.newPassword);
    if (generic) throw passwordError(generic, 'newPassword');
    const passwordHash = await this.hasher.hash(input.newPassword);

    const result = await this.database.transaction(async (tx): Promise<Checked<null>> => {
      const checked = await this.checkOtp(tx, input.verificationId, input.code, ['PASSWORD_RESET']);
      if (!checked.ok) return checked;
      const user = await this.repo.findUserById(tx, checked.value.userId, true);
      if (!user) return fail(new AppError('AUTH_ACCOUNT_NOT_FOUND', HttpStatus.NOT_FOUND));
      const personal = checkPassword(
        input.newPassword,
        [user.phone, user.email].filter((v) => v !== null),
      );
      if (personal) return fail(passwordError(personal, 'newPassword'));

      await this.repo.setPassword(tx, user.id, passwordHash);
      await this.repo.consumeOtp(tx, checked.value.id);
      const revoked = await this.repo.revokeAllSessions(tx, user.id, 'PASSWORD_RESET');
      await this.audit.record(tx, {
        action: 'auth.password.reset',
        entityType: 'user',
        entityId: user.id,
        actorUserId: user.id,
        after: { sessionsRevoked: revoked },
      });
      return { ok: true, value: null };
    });
    if (!result.ok) throw result.error;
  }

  // ---------------------------------------------------------------- account

  async currentUser(userId: string): Promise<CurrentUser> {
    return this.database.transaction(async (tx) => {
      const user = await this.repo.findUserById(tx, userId);
      if (!user) throw new AppError('UNAUTHENTICATED', HttpStatus.UNAUTHORIZED);
      return toCurrentUser(user, await this.accountKind(tx, userId));
    });
  }

  async devices(userId: string, sessionId: string | undefined): Promise<DeviceSummary[]> {
    return this.database.transaction(async (tx) => {
      const session = sessionId ? await this.repo.findSession(tx, sessionId) : undefined;
      const devices = await this.repo.listActiveDevices(tx, userId);
      return devices.map((d) => this.deviceSummary(d, session?.deviceId));
    });
  }

  /** Starts adding a second identifier (phone or email) to the account (D63). */
  async addIdentifier(userId: string, identifier: Identifier): Promise<OtpChallenge> {
    const user = await this.database.transaction(async (tx) => {
      const user = await this.repo.findUserById(tx, userId);
      if (!user) throw new AppError('UNAUTHENTICATED', HttpStatus.UNAUTHORIZED);
      if (identifier.kind === 'phone' ? user.phone : user.email) {
        throw new AppError('AUTH_IDENTIFIER_ALREADY_SET', HttpStatus.CONFLICT);
      }
      if (await this.repo.findUserByIdentifier(tx, identifier)) {
        throw new AppError('AUTH_IDENTIFIER_TAKEN', HttpStatus.CONFLICT);
      }
      return user;
    });
    await this.limitOtp(identifier.value, 'ADD_IDENTIFIER');
    const { otp, code } = await this.database.transaction((tx) =>
      this.createOtp(tx, user, 'ADD_IDENTIFIER', identifier.value, null),
    );
    await this.deliver(otp, code, user.preferredLocale);
    return this.challenge(otp);
  }

  async confirmIdentifier(
    userId: string,
    input: { verificationId: string; code: string },
  ): Promise<CurrentUser> {
    await this.rateLimiter.hit(LIMITS.otpVerifyPerIp, this.ip());
    const result = await this.database
      .transaction(async (tx): Promise<Checked<CurrentUser>> => {
        const checked = await this.checkOtp(tx, input.verificationId, input.code, [
          'ADD_IDENTIFIER',
        ]);
        if (!checked.ok) return checked;
        if (checked.value.userId !== userId) {
          return fail(new AppError('AUTH_OTP_INVALID', HttpStatus.UNPROCESSABLE_ENTITY));
        }
        const identifier = parseIdentifier(checked.value.destination)!;
        const user = await this.repo.setIdentifier(tx, userId, identifier);
        await this.repo.consumeOtp(tx, checked.value.id);
        await this.audit.record(tx, {
          action: 'user.identifier.add',
          entityType: 'user',
          entityId: userId,
          after: { kind: identifier.kind },
        });
        return { ok: true, value: toCurrentUser(user, await this.accountKind(tx, userId)) };
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error))
          throw new AppError('AUTH_IDENTIFIER_TAKEN', HttpStatus.CONFLICT);
        throw error;
      });
    if (!result.ok) throw result.error;
    return result.value;
  }

  /**
   * The owner closes their account (M11.2, D124): signed out everywhere at once, erased after
   * `ACCOUNT_CLOSURE_DAYS` by the worker unless they sign in and ask for it back.
   */
  async close(userId: string, password: string): Promise<AccountClosure> {
    await this.confirmPassword(userId, password);
    return this.database.transaction(async (tx) => {
      const user = await this.repo.findUserById(tx, userId, true);
      if (!user) throw new AppError('UNAUTHENTICATED', HttpStatus.UNAUTHORIZED);
      if (user.closedAt) return closure(user.closedAt);
      if (await this.repo.isPlatformAdmin(tx, userId)) {
        throw new AppError('ACCOUNT_IS_ADMIN', HttpStatus.CONFLICT);
      }
      if (await this.staffRoles.ownsWorkspace(tx, userId)) {
        throw new AppError('ACCOUNT_OWNS_WORKSPACE', HttpStatus.CONFLICT);
      }
      const closedAt = new Date();
      await this.repo.setClosed(tx, userId, closedAt);
      await this.repo.consumeAllOtps(tx, userId);
      await this.repo.revokeAllSessions(tx, userId, 'ACCOUNT_CLOSED');
      await this.audit.record(tx, {
        action: 'user.close',
        entityType: 'user',
        entityId: userId,
        actorUserId: userId,
      });
      return closure(closedAt);
    });
  }

  /** Before something only the account's owner may do on a device that is signed in. */
  async confirmPassword(userId: string, password: string): Promise<void> {
    await this.rateLimiter.hit(LIMITS.passwordPerUser, userId);
    const known = await this.database.transaction((tx) => this.repo.findUserById(tx, userId));
    if (!known) throw new AppError('UNAUTHENTICATED', HttpStatus.UNAUTHORIZED);
    if (!(await this.hasher.verify(password, known.passwordHash))) {
      throw passwordError('WRONG_PASSWORD', 'password');
    }
  }

  // ---------------------------------------------------------------- internals

  private async reopen(tx: Tx, userId: string): Promise<void> {
    // Read again under a lock: the worker may be erasing it right now.
    const user = await this.repo.findUserById(tx, userId, true);
    if (!user) throw invalidCredentials();
    if (!user.closedAt) return;
    await this.repo.setClosed(tx, userId, null);
    await this.audit.record(tx, {
      action: 'user.restore',
      entityType: 'user',
      entityId: userId,
      actorUserId: userId,
    });
  }

  private ip(): string {
    return requestContext.get()?.ip ?? 'unknown';
  }

  /**
   * Resend cooldown first (it does not use up the daily quota), then the daily caps (D63).
   * The cooldown is per purpose: verifying a new device right after sign-up is not a resend.
   */
  private async limitOtp(destination: string, purpose: OtpRow['purpose']): Promise<void> {
    await this.rateLimiter.hit(LIMITS.otpCooldown, `${purpose}:${destination}`);
    await this.rateLimiter.hit(LIMITS.otpPerDestination, destination);
    await this.rateLimiter.hit(LIMITS.otpPerIp, this.ip());
  }

  private otpHash(destination: string, code: string): string {
    return hmac(this.env.OTP_PEPPER, `${destination}:${code}`);
  }

  /**
   * An account the stores' reviewers sign in with (M11.6, D125): named on the server, and never one
   * with a role beyond student or parent.
   */
  private async isReviewer(tx: Tx, user: UserRow): Promise<boolean> {
    const named = this.env.REVIEW_ACCOUNTS;
    if (![user.phone, user.email].some((v) => v !== null && named.includes(v))) return false;
    return !(await this.accountKind(tx, user.id)).isStaff;
  }

  private async createOtp(
    tx: Tx,
    user: UserRow,
    purpose: OtpRow['purpose'],
    destination: string,
    deviceKeyHash: string | null,
  ): Promise<{ otp: OtpRow; code: string; fixed: boolean }> {
    // Reviewers have neither the phone nor the inbox, so a new device of theirs takes a code they
    // were given, and nothing is sent. They get here only with the right password.
    const reviewCode =
      purpose === 'NEW_DEVICE' && (await this.isReviewer(tx, user))
        ? this.env.REVIEW_CODE
        : undefined;
    const code = reviewCode ?? generateOtpCode();
    const otp = await this.repo.insertOtp(tx, {
      userId: user.id,
      purpose,
      channel: destination.startsWith('+') ? 'WHATSAPP' : 'EMAIL',
      destination,
      codeHash: this.otpHash(destination, code),
      expiresAt: new Date(Date.now() + OTP_TTL_SECONDS * 1000),
      deviceKeyHash,
    });
    return { otp, code, fixed: reviewCode !== undefined };
  }

  private async deliver(otp: OtpRow, code: string, locale: 'ar' | 'en'): Promise<void> {
    try {
      await this.otpSender.send({
        channel: otp.channel,
        destination: otp.destination,
        code,
        locale,
        brand: requestContext.get()?.platform?.name,
      });
    } catch (error) {
      this.logger.error(`OTP delivery failed (${otp.channel}): ${String(error)}`);
      throw new AppError('AUTH_OTP_DELIVERY_FAILED', HttpStatus.BAD_GATEWAY);
    }
  }

  /** Checks a code. Wrong codes are counted in the database, so the caller must commit, not throw. */
  private async checkOtp(
    tx: Tx,
    id: string,
    code: string,
    purposes: OtpRow['purpose'][],
  ): Promise<Checked<OtpRow>> {
    const otp = await this.repo.findOtpForUpdate(tx, id);
    if (!otp || !purposes.includes(otp.purpose)) {
      return fail(new AppError('AUTH_OTP_INVALID', HttpStatus.UNPROCESSABLE_ENTITY));
    }
    if (otp.consumedAt || otp.expiresAt.getTime() < Date.now()) {
      return fail(new AppError('AUTH_OTP_EXPIRED', HttpStatus.UNPROCESSABLE_ENTITY));
    }
    if (otp.attempts >= OTP_MAX_ATTEMPTS) {
      return fail(new AppError('AUTH_OTP_TOO_MANY_ATTEMPTS', HttpStatus.UNPROCESSABLE_ENTITY));
    }
    if (!safeEqual(otp.codeHash, this.otpHash(otp.destination, code))) {
      const attempts = await this.repo.addOtpAttempt(tx, otp.id);
      const attemptsRemaining = OTP_MAX_ATTEMPTS - attempts;
      return fail(
        attemptsRemaining > 0
          ? new AppError('AUTH_OTP_INVALID', HttpStatus.UNPROCESSABLE_ENTITY, {
              extensions: { attemptsRemaining },
            })
          : new AppError('AUTH_OTP_TOO_MANY_ATTEMPTS', HttpStatus.UNPROCESSABLE_ENTITY),
      );
    }
    return { ok: true, value: otp };
  }

  private challenge(otp: OtpRow): OtpChallenge {
    return {
      verificationId: otp.id,
      channel: otp.channel,
      destination: maskDestination(otp.destination),
      expiresAt: otp.expiresAt.toISOString(),
      resendAvailableAt: new Date(
        otp.createdAt.getTime() + OTP_RESEND_COOLDOWN_SECONDS * 1000,
      ).toISOString(),
    };
  }

  private deviceSummary(device: DeviceRow, currentDeviceId?: string): DeviceSummary {
    return {
      id: device.id,
      platform: device.platform,
      label: device.label,
      registeredAt: device.createdAt.toISOString(),
      lastSeenAt: device.lastSeenAt.toISOString(),
      current: device.id === currentDeviceId,
    };
  }

  /** Throws AUTH_DEVICE_LIMIT_REACHED, listing the registered devices (section 10.2). */
  private async assertDeviceSlot(tx: Tx, userId: string): Promise<void> {
    const limit = deviceLimitFor(await this.accountKind(tx, userId));
    if (limit === null) return;
    const devices = await this.repo.listActiveDevices(tx, userId);
    if (devices.length >= limit) {
      throw new AppError('AUTH_DEVICE_LIMIT_REACHED', HttpStatus.FORBIDDEN, {
        extensions: { limit, devices: devices.map((d) => this.deviceSummary(d)) },
      });
    }
  }

  private async registerDevice(
    tx: Tx,
    userId: string,
    info: DeviceInfo,
    keyHash: string,
    /** Another device than the first: staff hear about it (section 10, staff accounts). */
    added = false,
  ): Promise<DeviceRow> {
    const existing = await this.repo.findActiveDevice(tx, userId, keyHash);
    if (existing) {
      await this.repo.touchDevice(tx, existing.id, info.label);
      return existing;
    }
    await this.assertDeviceSlot(tx, userId);
    const device = await this.repo.insertDevice(tx, {
      userId,
      deviceKeyHash: keyHash,
      platform: info.platform,
      label: info.label,
    });
    await this.audit.record(tx, {
      action: 'auth.device.register',
      entityType: 'user_device',
      entityId: device.id,
      actorUserId: userId,
      after: { platform: info.platform, label: info.label },
    });
    if (added) {
      const staff = await this.staffRoles.rolesOf(tx, userId);
      if (staff.isTeacher || staff.isAssistant) {
        await this.notifier.notify(tx, [userId], null, {
          kind: 'NEW_DEVICE',
          params: { device: info.label ?? info.platform },
          link: '/account',
        });
      }
    }
    return device;
  }

  private async startSession(tx: Tx, user: UserRow, deviceId: string): Promise<IssuedSession> {
    const kind = await this.accountKind(tx, user.id);
    const secret = randomToken();
    const expiresAt = new Date(Date.now() + sessionLifetimeFor(kind) * 1000);
    const session = await this.repo.insertSession(tx, {
      userId: user.id,
      deviceId,
      refreshTokenHash: sha256(secret),
      expiresAt,
    });
    return this.issue(user, kind, session.id, secret, expiresAt);
  }

  /** Student / teacher / assistant flags of a user; staff rules apply to teachers and assistants. */
  private async accountKind(tx: Tx, userId: string): Promise<AccountKind> {
    // One connection per transaction: queries run one after another.
    const isStudent = await this.repo.hasStudentProfile(tx, userId);
    const isParent = await this.repo.hasParentProfile(tx, userId);
    const staff = await this.staffRoles.rolesOf(tx, userId);
    const isPlatformAdmin = await this.repo.isPlatformAdmin(tx, userId);
    return accountKindFrom({ isStudent, isParent, ...staff, isPlatformAdmin });
  }

  private async issue(
    user: UserRow,
    kind: AccountKind,
    sessionId: string,
    secret: string,
    expiresAt: Date,
  ): Promise<IssuedSession> {
    const access = await this.tokens.issueAccessToken({ userId: user.id, sessionId });
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt,
      refreshToken: `${sessionId}.${secret}`,
      refreshTokenExpiresAt: expiresAt,
      user: toCurrentUser(user, kind),
    };
  }

  private parseRefreshToken(token: string): { sessionId: string; secret: string } | null {
    const match = /^([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/.exec(token);
    return match ? { sessionId: match[1], secret: match[2] } : null;
  }
}
