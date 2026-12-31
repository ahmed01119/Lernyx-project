import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { ERASED_NAME, type Identifier, type ReportBucket } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import { bucketOf, type Period, periodBounds } from '../../../database/period.js';
import {
  otpCodes,
  parentProfiles,
  platformAdmins,
  studentProfiles,
  userConsents,
  userDevices,
  users,
  userSessions,
  type DeviceRow,
  type OtpRow,
  type PlatformAdminRow,
  type SessionRow,
  type UserRow,
} from './identity.schema.js';

const now = () => new Date();

type AccountType = 'STUDENT' | 'TEACHER' | 'PARENT';

/** Database access for the identity module. Every method runs inside the caller's transaction. */
@Injectable()
export class IdentityRepository {
  // ---- Users ----

  async findUserByIdentifier(tx: Tx, identifier: Identifier): Promise<UserRow | undefined> {
    const column = identifier.kind === 'phone' ? users.phone : users.email;
    const [user] = await tx
      .select()
      .from(users)
      .where(and(eq(column, identifier.value), isNull(users.deletedAt)));
    return user;
  }

  /** `lock` serialises device registration for one user (the device limit check). */
  async findUserById(tx: Tx, id: string, lock = false): Promise<UserRow | undefined> {
    const query = tx
      .select()
      .from(users)
      .where(and(eq(users.id, id), isNull(users.deletedAt)));
    const [user] = lock ? await query.for('update') : await query;
    return user;
  }

  /**
   * Students and parents get a profile; teachers apply for a workspace instead (D65).
   */
  async insertUser(
    tx: Tx,
    data: {
      fullName: string;
      identifier: Identifier;
      passwordHash: string;
      locale: 'ar' | 'en';
      accountType: AccountType;
    },
  ): Promise<UserRow> {
    const [user] = await tx
      .insert(users)
      .values({
        fullName: data.fullName,
        [data.identifier.kind]: data.identifier.value,
        passwordHash: data.passwordHash,
        preferredLocale: data.locale,
      })
      .returning();
    await this.addProfile(tx, user.id, data.accountType);
    return user;
  }

  /** Someone registers again with an identifier that was never verified: start over. */
  async resetPendingUser(
    tx: Tx,
    id: string,
    data: {
      fullName: string;
      passwordHash: string;
      locale: 'ar' | 'en';
      accountType: AccountType;
    },
  ): Promise<UserRow> {
    const [user] = await tx
      .update(users)
      .set({
        fullName: data.fullName,
        passwordHash: data.passwordHash,
        preferredLocale: data.locale,
      })
      .where(eq(users.id, id))
      .returning();
    // They may have picked another kind of account this time.
    await tx.delete(studentProfiles).where(eq(studentProfiles.userId, id));
    await tx.delete(parentProfiles).where(eq(parentProfiles.userId, id));
    await this.addProfile(tx, id, data.accountType);
    return user;
  }

  private async addProfile(tx: Tx, userId: string, type: AccountType): Promise<void> {
    if (type === 'STUDENT') await tx.insert(studentProfiles).values({ userId });
    if (type === 'PARENT') await this.addParentProfile(tx, userId);
  }

  async addParentProfile(tx: Tx, userId: string): Promise<void> {
    await tx.insert(parentProfiles).values({ userId }).onConflictDoNothing();
  }

  async hasParentProfile(tx: Tx, userId: string): Promise<boolean> {
    const [row] = await tx
      .select({ userId: parentProfiles.userId })
      .from(parentProfiles)
      .where(eq(parentProfiles.userId, userId));
    return row !== undefined;
  }

  async recordConsents(tx: Tx, userId: string, version: string, ip: string | undefined) {
    await tx.insert(userConsents).values([
      { userId, document: 'TERMS', version, ip },
      { userId, document: 'PRIVACY', version, ip },
    ]);
  }

  async markIdentifierVerified(tx: Tx, user: UserRow, destination: string): Promise<void> {
    const field = destination === user.phone ? 'phoneVerifiedAt' : 'emailVerifiedAt';
    await tx
      .update(users)
      .set({
        [field]: now(),
        status: user.status === 'PENDING_VERIFICATION' ? 'ACTIVE' : user.status,
      })
      .where(eq(users.id, user.id));
  }

  async setIdentifier(tx: Tx, userId: string, identifier: Identifier): Promise<UserRow> {
    const values =
      identifier.kind === 'phone'
        ? { phone: identifier.value, phoneVerifiedAt: now() }
        : { email: identifier.value, emailVerifiedAt: now() };
    const [user] = await tx.update(users).set(values).where(eq(users.id, userId)).returning();
    return user;
  }

  async setPassword(tx: Tx, userId: string, passwordHash: string): Promise<void> {
    await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));
  }

  /** Closes the account, or opens it again with null (M11.2). */
  async setClosed(tx: Tx, userId: string, closedAt: Date | null): Promise<void> {
    await tx.update(users).set({ closedAt }).where(eq(users.id, userId));
  }

  /** Accounts closed before `limit` and not erased yet. */
  async closedBefore(tx: Tx, limit: Date, max: number): Promise<string[]> {
    const rows = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(isNull(users.deletedAt), lt(users.closedAt, limit)))
      .orderBy(asc(users.closedAt))
      .limit(max);
    return rows.map((r) => r.id);
  }

  /** Name, phone, email and what tells their devices apart. The row stays for what points to it. */
  async erase(tx: Tx, userId: string): Promise<void> {
    await tx.delete(otpCodes).where(eq(otpCodes.userId, userId));
    await tx.update(userConsents).set({ ip: null }).where(eq(userConsents.userId, userId));
    await tx
      .update(userDevices)
      .set({
        deviceKeyHash: sql`'erased:' || ${userDevices.id}`,
        label: '',
        removedAt: sql`coalesce(${userDevices.removedAt}, now())`,
      })
      .where(eq(userDevices.userId, userId));
    await tx
      .update(users)
      .set({
        fullName: ERASED_NAME,
        phone: null,
        email: null,
        phoneVerifiedAt: null,
        emailVerifiedAt: null,
        passwordHash: '',
        deletedAt: now(),
      })
      .where(eq(users.id, userId));
  }

  async hasStudentProfile(tx: Tx, userId: string): Promise<boolean> {
    const [row] = await tx
      .select({ userId: studentProfiles.userId })
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, userId));
    return row !== undefined;
  }

  /** The student's grade: undefined when the account has no student profile. */
  async studentGrade(tx: Tx, userId: string): Promise<string | null | undefined> {
    const [row] = await tx
      .select({ gradeLevelId: studentProfiles.gradeLevelId })
      .from(studentProfiles)
      .where(eq(studentProfiles.userId, userId));
    return row ? row.gradeLevelId : undefined;
  }

  async setStudentGrade(tx: Tx, userId: string, gradeLevelId: string): Promise<boolean> {
    const rows = await tx
      .update(studentProfiles)
      .set({ gradeLevelId })
      .where(eq(studentProfiles.userId, userId))
      .returning({ userId: studentProfiles.userId });
    return rows.length > 0;
  }

  /** Verified-email lookup for invitations; never returns unverified or deleted accounts. */
  async findByVerifiedEmail(tx: Tx, email: string): Promise<UserRow | undefined> {
    const [user] = await tx
      .select()
      .from(users)
      .where(
        and(eq(users.email, email), isNull(users.deletedAt), isNotNull(users.emailVerifiedAt)),
      );
    return user;
  }

  async findUsersByIds(tx: Tx, ids: string[]): Promise<UserRow[]> {
    if (ids.length === 0) return [];
    return tx.select().from(users).where(inArray(users.id, ids));
  }

  /** Platform-wide account numbers for the Super Admin dashboard. */
  async countUsers(tx: Tx, since: Date) {
    const [row] = await tx
      .select({
        total: count(),
        recent: sql<number>`count(*) filter (where ${users.createdAt} >= ${since})::int`,
      })
      .from(users)
      .where(isNull(users.deletedAt));
    const [students] = await tx
      .select({ value: count() })
      .from(studentProfiles)
      .innerJoin(users, and(eq(users.id, studentProfiles.userId), isNull(users.deletedAt)));
    return { total: row.total, newSince: row.recent, students: students.value };
  }

  /**
   * Student accounts now, and those opened in the period, in all and per day or month (M4.5c-1).
   * Deleted accounts are left out.
   */
  async studentSignups(tx: Tx, p: Period, bucket: ReportBucket) {
    const { start, end } = periodBounds(p);
    const result = await tx.execute<{
      at: string | null;
      n: number | string;
      total: number | string;
    }>(sql`
      with s as (
        select u.created_at from users u join student_profiles p on p.user_id = u.id
        where u.deleted_at is null
      )
      select null as at, 0 as n, (select count(*) from s) as total
      union all
      select ${bucketOf(sql`created_at`, bucket)} as at, count(*) as n, 0 from s
      where created_at >= ${start} and created_at < ${end}
      group by 1`);
    const total = Number(result.rows.find((r) => r.at === null)?.total ?? 0);
    const series = result.rows
      .filter((r) => r.at !== null)
      .map((r) => ({ at: r.at!, value: Number(r.n) }))
      .sort((a, b) => a.at.localeCompare(b.at));
    return { total, series };
  }

  // ---- Platform admins ----

  async findPlatformAdmin(tx: Tx, userId: string): Promise<PlatformAdminRow | undefined> {
    const [row] = await tx
      .select()
      .from(platformAdmins)
      .where(and(eq(platformAdmins.userId, userId), isNull(platformAdmins.disabledAt)));
    return row;
  }

  async isPlatformAdmin(tx: Tx, userId: string): Promise<boolean> {
    return (await this.findPlatformAdmin(tx, userId)) !== undefined;
  }

  /** Records a used TOTP step; false if an equal or later step was already used (replay or race). */
  async claimTotpStep(tx: Tx, userId: string, step: number): Promise<boolean> {
    const claimed = await tx
      .update(platformAdmins)
      .set({ totpLastStep: step })
      .where(
        and(
          eq(platformAdmins.userId, userId),
          sql`(${platformAdmins.totpLastStep} is null or ${platformAdmins.totpLastStep} < ${step})`,
        ),
      )
      .returning({ userId: platformAdmins.userId });
    return claimed.length > 0;
  }

  /** Creates or re-keys a Super Admin (command line only). */
  async upsertPlatformAdmin(tx: Tx, userId: string, encryptedSecret: string): Promise<void> {
    await tx
      .insert(platformAdmins)
      .values({ userId, totpSecret: encryptedSecret })
      .onConflictDoUpdate({
        target: platformAdmins.userId,
        set: { totpSecret: encryptedSecret, totpLastStep: null, disabledAt: null },
      });
  }

  // ---- One-time codes ----

  async insertOtp(
    tx: Tx,
    data: Pick<
      OtpRow,
      'userId' | 'purpose' | 'channel' | 'destination' | 'codeHash' | 'expiresAt'
    > & {
      deviceKeyHash: string | null;
    },
  ): Promise<OtpRow> {
    const [otp] = await tx.insert(otpCodes).values(data).returning();
    return otp;
  }

  async findOtpForUpdate(tx: Tx, id: string): Promise<OtpRow | undefined> {
    const [otp] = await tx.select().from(otpCodes).where(eq(otpCodes.id, id)).for('update');
    return otp;
  }

  /** Codes sent and not used yet stop working. */
  async consumeAllOtps(tx: Tx, userId: string): Promise<void> {
    await tx
      .update(otpCodes)
      .set({ consumedAt: now() })
      .where(and(eq(otpCodes.userId, userId), isNull(otpCodes.consumedAt)));
  }

  async addOtpAttempt(tx: Tx, id: string): Promise<number> {
    const [row] = await tx
      .update(otpCodes)
      .set({ attempts: sql`${otpCodes.attempts} + 1` })
      .where(eq(otpCodes.id, id))
      .returning({ attempts: otpCodes.attempts });
    return row.attempts;
  }

  async consumeOtp(tx: Tx, id: string): Promise<void> {
    await tx.update(otpCodes).set({ consumedAt: now() }).where(eq(otpCodes.id, id));
  }

  // ---- Devices ----

  async findActiveDevice(tx: Tx, userId: string, keyHash: string): Promise<DeviceRow | undefined> {
    const [device] = await tx
      .select()
      .from(userDevices)
      .where(
        and(
          eq(userDevices.userId, userId),
          eq(userDevices.deviceKeyHash, keyHash),
          isNull(userDevices.removedAt),
        ),
      );
    return device;
  }

  async listActiveDevices(tx: Tx, userId: string): Promise<DeviceRow[]> {
    return tx
      .select()
      .from(userDevices)
      .where(and(eq(userDevices.userId, userId), isNull(userDevices.removedAt)))
      .orderBy(asc(userDevices.createdAt));
  }

  async countActiveDevices(tx: Tx, userId: string): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(userDevices)
      .where(and(eq(userDevices.userId, userId), isNull(userDevices.removedAt)));
    return row.value;
  }

  async insertDevice(
    tx: Tx,
    data: Pick<DeviceRow, 'userId' | 'deviceKeyHash' | 'platform' | 'label'>,
  ): Promise<DeviceRow> {
    const [device] = await tx.insert(userDevices).values(data).returning();
    return device;
  }

  async touchDevice(tx: Tx, id: string, label: string): Promise<void> {
    await tx.update(userDevices).set({ lastSeenAt: now(), label }).where(eq(userDevices.id, id));
  }

  async findDeviceById(tx: Tx, id: string): Promise<DeviceRow | undefined> {
    const [device] = await tx.select().from(userDevices).where(eq(userDevices.id, id));
    return device;
  }

  async openSessions(tx: Tx, ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const rows = await tx
      .select({ id: userSessions.id })
      .from(userSessions)
      .where(
        and(
          inArray(userSessions.id, ids),
          isNull(userSessions.revokedAt),
          sql`${userSessions.expiresAt} > now()`,
        ),
      );
    return new Set(rows.map((r) => r.id));
  }

  async deviceKeyOfSession(tx: Tx, sessionId: string): Promise<string | undefined> {
    const [row] = await tx
      .select({ key: userDevices.deviceKeyHash })
      .from(userSessions)
      .innerJoin(userDevices, eq(userDevices.id, userSessions.deviceId))
      .where(eq(userSessions.id, sessionId));
    return row?.key;
  }

  /** Soft-removes a device; returns false if it was already removed. */
  async removeDevice(tx: Tx, id: string, removedByUserId: string): Promise<boolean> {
    const removed = await tx
      .update(userDevices)
      .set({ removedAt: now(), removedByUserId })
      .where(and(eq(userDevices.id, id), isNull(userDevices.removedAt)))
      .returning({ id: userDevices.id });
    return removed.length > 0;
  }

  // ---- Sessions ----

  async insertSession(
    tx: Tx,
    data: Pick<SessionRow, 'userId' | 'deviceId' | 'refreshTokenHash' | 'expiresAt'>,
  ): Promise<SessionRow> {
    const [session] = await tx.insert(userSessions).values(data).returning();
    return session;
  }

  async findSessionForUpdate(tx: Tx, id: string): Promise<SessionRow | undefined> {
    const [session] = await tx
      .select()
      .from(userSessions)
      .where(eq(userSessions.id, id))
      .for('update');
    return session;
  }

  async findSession(tx: Tx, id: string): Promise<SessionRow | undefined> {
    const [session] = await tx.select().from(userSessions).where(eq(userSessions.id, id));
    return session;
  }

  async rotateSession(
    tx: Tx,
    session: SessionRow,
    newHash: string,
    expiresAt: Date,
  ): Promise<void> {
    await tx
      .update(userSessions)
      .set({
        refreshTokenHash: newHash,
        previousTokenHash: session.refreshTokenHash,
        rotatedAt: now(),
        lastUsedAt: now(),
        expiresAt,
      })
      .where(eq(userSessions.id, session.id));
  }

  async revokeSession(tx: Tx, id: string, reason: SessionRow['revokeReason']): Promise<void> {
    await tx
      .update(userSessions)
      .set({ revokedAt: now(), revokeReason: reason })
      .where(and(eq(userSessions.id, id), isNull(userSessions.revokedAt)));
  }

  async revokeDeviceSessions(
    tx: Tx,
    deviceId: string,
    reason: SessionRow['revokeReason'],
  ): Promise<number> {
    const revoked = await tx
      .update(userSessions)
      .set({ revokedAt: now(), revokeReason: reason })
      .where(and(eq(userSessions.deviceId, deviceId), isNull(userSessions.revokedAt)))
      .returning({ id: userSessions.id });
    return revoked.length;
  }

  async revokeAllSessions(
    tx: Tx,
    userId: string,
    reason: SessionRow['revokeReason'],
  ): Promise<number> {
    const revoked = await tx
      .update(userSessions)
      .set({ revokedAt: now(), revokeReason: reason })
      .where(and(eq(userSessions.userId, userId), isNull(userSessions.revokedAt)))
      .returning({ id: userSessions.id });
    return revoked.length;
  }
}
