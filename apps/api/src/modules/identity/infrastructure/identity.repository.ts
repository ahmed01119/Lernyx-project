import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, isNull, sql } from 'drizzle-orm';
import type { Identifier } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import type { AccountKind } from '../domain/account-policy.js';
import {
  otpCodes,
  studentProfiles,
  userConsents,
  userDevices,
  users,
  userSessions,
  type DeviceRow,
  type OtpRow,
  type SessionRow,
  type UserRow,
} from './identity.schema.js';

const now = () => new Date();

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

  async insertStudent(
    tx: Tx,
    data: { fullName: string; identifier: Identifier; passwordHash: string; locale: 'ar' | 'en' },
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
    await tx.insert(studentProfiles).values({ userId: user.id });
    return user;
  }

  /** Someone registers again with an identifier that was never verified: start over. */
  async resetPendingUser(
    tx: Tx,
    id: string,
    data: { fullName: string; passwordHash: string; locale: 'ar' | 'en' },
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
    return user;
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

  /** Staff = workspace member or Super Admin. Neither exists before M0.4/M0.5, so everyone is a student. */
  resolveAccountKind(_tx: Tx, _userId: string): Promise<AccountKind> {
    return Promise.resolve({ isStaff: false });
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
