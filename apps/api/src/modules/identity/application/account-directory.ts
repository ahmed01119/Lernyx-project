import { Injectable } from '@nestjs/common';
import type { DeviceSummary, Identifier, ReportBucket, ReportPoint } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import type { Period } from '../../../database/period.js';
import { IdentityRepository } from '../infrastructure/identity.repository.js';

/** What other modules may know about an account. */
export interface AccountInfo {
  id: string;
  fullName: string;
  email: string | null;
  emailVerified: boolean;
  phone: string | null;
  /** The phone was confirmed by a code sent to it. */
  phoneVerified: boolean;
  preferredLocale: 'ar' | 'en';
  /** Closed by its owner, or already erased (M11.2): no messages go to it. */
  closed: boolean;
}

/**
 * Identity's public surface for other modules (section 7.1: modules never read each other's
 * tables). Methods run inside the caller's transaction, so a workspace action and its effect on
 * an account commit together with the audit record.
 */
@Injectable()
export class AccountDirectory {
  constructor(private readonly repo: IdentityRepository) {}

  async find(tx: Tx, userId: string): Promise<AccountInfo | undefined> {
    const user = await this.repo.findUserById(tx, userId);
    return user && !user.deletedAt ? toInfo(user) : undefined;
  }

  async findByVerifiedEmail(tx: Tx, email: string): Promise<AccountInfo | undefined> {
    const user = await this.repo.findByVerifiedEmail(tx, email);
    return user ? toInfo(user) : undefined;
  }

  /**
   * An active student account by phone or email (M2.1b: the team gives a student access). Teacher
   * accounts and accounts not yet verified are not returned.
   */
  async findStudent(tx: Tx, identifier: Identifier): Promise<AccountInfo | undefined> {
    const user = await this.repo.findUserByIdentifier(tx, identifier);
    if (!user || user.status !== 'ACTIVE' || user.closedAt) return undefined;
    return (await this.repo.hasStudentProfile(tx, user.id)) ? toInfo(user) : undefined;
  }

  async findMany(tx: Tx, userIds: string[]): Promise<Map<string, AccountInfo>> {
    const users = await this.repo.findUsersByIds(tx, [...new Set(userIds)]);
    return new Map(users.map((u) => [u.id, toInfo(u)]));
  }

  /** Student accounts now and those opened in the period, per day or month (M4.5c-1). */
  studentSignups(
    tx: Tx,
    p: Period,
    bucket: ReportBucket,
  ): Promise<{ total: number; series: ReportPoint[] }> {
    return this.repo.studentSignups(tx, p, bucket);
  }

  async counts(tx: Tx): Promise<{ total: number; students: number; newLast7Days: number }> {
    const counts = await this.repo.countUsers(tx, new Date(Date.now() - 7 * 86_400_000));
    return { total: counts.total, students: counts.students, newLast7Days: counts.newSince };
  }

  /** Marks the account as a parent's, once it follows a child (M6.1). */
  becomeParent(tx: Tx, userId: string): Promise<void> {
    return this.repo.addParentProfile(tx, userId);
  }

  /** Whether the account follows children, or was opened as a parent's (M6.1). */
  isParent(tx: Tx, userId: string): Promise<boolean> {
    return this.repo.hasParentProfile(tx, userId);
  }

  /** Undefined when the account is not a student. */
  studentGrade(tx: Tx, userId: string): Promise<string | null | undefined> {
    return this.repo.studentGrade(tx, userId);
  }

  /** False when the account is not a student. */
  setStudentGrade(tx: Tx, userId: string, gradeLevelId: string): Promise<boolean> {
    return this.repo.setStudentGrade(tx, userId, gradeLevelId);
  }

  /** Same for every account signed in on one browser or phone; undefined for an unknown session. */
  deviceKeyOfSession(tx: Tx, sessionId: string): Promise<string | undefined> {
    return this.repo.deviceKeyOfSession(tx, sessionId);
  }

  /** Those of these sessions that are still signed in. */
  openSessions(tx: Tx, sessionIds: string[]): Promise<Set<string>> {
    return this.repo.openSessions(tx, sessionIds);
  }

  async listDevices(tx: Tx, userId: string): Promise<DeviceSummary[]> {
    const devices = await this.repo.listActiveDevices(tx, userId);
    return devices.map((d) => ({
      id: d.id,
      platform: d.platform,
      label: d.label,
      registeredAt: d.createdAt.toISOString(),
      lastSeenAt: d.lastSeenAt.toISOString(),
      current: false,
    }));
  }

  /**
   * Removes one of the user's devices and signs it out (D20). Returns false when the device
   * does not belong to the user or is already removed.
   */
  async removeDevice(
    tx: Tx,
    userId: string,
    deviceId: string,
    removedByUserId: string,
  ): Promise<boolean> {
    const device = await this.repo.findDeviceById(tx, deviceId);
    if (!device || device.userId !== userId || device.removedAt) return false;
    await this.repo.removeDevice(tx, deviceId, removedByUserId);
    await this.repo.revokeDeviceSessions(tx, deviceId, 'DEVICE_REMOVED');
    return true;
  }
}

function toInfo(user: {
  id: string;
  fullName: string;
  email: string | null;
  emailVerifiedAt: Date | null;
  phone: string | null;
  phoneVerifiedAt: Date | null;
  preferredLocale: 'ar' | 'en';
  closedAt: Date | null;
  deletedAt: Date | null;
}): AccountInfo {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    emailVerified: user.emailVerifiedAt !== null,
    phone: user.phone,
    phoneVerified: user.phoneVerifiedAt !== null,
    preferredLocale: user.preferredLocale,
    closed: user.closedAt !== null || user.deletedAt !== null,
  };
}
