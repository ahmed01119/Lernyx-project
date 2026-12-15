import { HttpStatus, Injectable } from '@nestjs/common';
import type { ActivityEntry, DeviceSummary, StaffOverviewEntry } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { WorkspacesRepository } from '../infrastructure/workspaces.repository.js';
import { actingMember } from './acting-member.js';

const DAY_MS = 86_400_000;

/**
 * Oversight of assistants (D67): what each one did and how active they are, from the audit log.
 * The owner's own actions are not shown. Quality metrics (response times, grading turnaround)
 * are added when support (M4) and assessment (M2) exist.
 */
@Injectable()
export class SupervisionService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: WorkspacesRepository,
    private readonly accounts: AccountDirectory,
  ) {}

  async activity(query: {
    cursor?: string;
    limit: number;
    memberId?: string;
  }): Promise<{ data: ActivityEntry[]; nextCursor: string | null }> {
    return this.database.transaction(async (tx) => {
      const staff = await this.repo.staffUserIds(tx);
      let actorIds = [...staff.keys()];
      if (query.memberId) {
        actorIds = actorIds.filter((userId) => staff.get(userId) === query.memberId);
        if (actorIds.length === 0) throw new AppError('MEMBER_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      const rows = await this.repo.staffActivity(
        tx,
        actorIds,
        query.limit + 1,
        decodeCursor(query.cursor),
      );
      const page = rows.slice(0, query.limit);
      const names = await this.accounts.findMany(
        tx,
        page.flatMap((r) => (r.actorUserId ? [r.actorUserId] : [])),
      );
      const last = page.at(-1);
      return {
        data: page.map((r) => ({
          id: r.id,
          occurredAt: r.occurredAt.toISOString(),
          memberId: r.actorUserId ? (staff.get(r.actorUserId) ?? null) : null,
          actorName: r.actorUserId ? (names.get(r.actorUserId)?.fullName ?? null) : null,
          action: r.action,
          entityType: r.entityType,
          entityId: r.entityId,
        })),
        nextCursor:
          rows.length > query.limit && last ? encodeCursor(last.cursorTime, last.id) : null,
      };
    });
  }

  async overview(): Promise<StaffOverviewEntry[]> {
    return this.database.transaction(async (tx) => {
      const members = (await this.repo.listActiveMembers(tx)).filter((m) => !m.isOwner);
      const userIds = members.map((m) => m.userId);
      const now = Date.now();
      const counts30 = await this.repo.actionCounts(tx, userIds, new Date(now - 30 * DAY_MS));
      const roleIds = await this.repo.memberRoleIds(
        tx,
        members.map((m) => m.id),
      );
      const roles = await this.repo.listRoles(tx);
      const accounts = await this.accounts.findMany(tx, userIds);
      const counts7 = await this.repo.actionCounts(tx, userIds, new Date(now - 7 * DAY_MS));
      const roleNames = new Map(roles.map((r) => [r.id, r.name]));

      return members.map((m) => {
        const mine30 = counts30.filter((c) => c.actorUserId === m.userId);
        return {
          memberId: m.id,
          fullName: accounts.get(m.userId)?.fullName ?? '',
          roles: (roleIds.get(m.id) ?? []).flatMap((id) => roleNames.get(id) ?? []),
          lastActiveAt: m.lastActiveAt?.toISOString() ?? null,
          actionsLast7Days: sum(counts7.filter((c) => c.actorUserId === m.userId)),
          actionsLast30Days: sum(mine30),
          topActions: mine30
            .sort((a, b) => b.value - a.value)
            .slice(0, 3)
            .map((c) => ({ action: c.action, count: c.value })),
        };
      });
    });
  }
}

/**
 * Device management of the workspace's students (D20): staff with the permission see and remove
 * the devices of students enrolled in this workspace only.
 */
@Injectable()
export class StudentDevicesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: WorkspacesRepository,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
  ) {}

  async list(studentUserId: string): Promise<DeviceSummary[]> {
    return this.database.transaction(async (tx) => {
      if (!(await this.repo.isActiveStudent(tx, studentUserId))) {
        throw new AppError('STUDENT_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      return this.accounts.listDevices(tx, studentUserId);
    });
  }

  async remove(studentUserId: string, deviceId: string): Promise<void> {
    const actor = actingMember();
    await this.database.transaction(async (tx) => {
      if (!(await this.repo.isActiveStudent(tx, studentUserId))) {
        throw new AppError('STUDENT_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      const removed = await this.accounts.removeDevice(tx, studentUserId, deviceId, actor.userId);
      if (!removed) throw new AppError('DEVICE_NOT_FOUND', HttpStatus.NOT_FOUND);
      await this.audit.record(tx, {
        action: 'student.device.remove',
        entityType: 'user_device',
        entityId: deviceId,
        after: { studentUserId },
      });
    });
  }
}

function sum(rows: { value: number }[]): number {
  return rows.reduce((total, r) => total + r.value, 0);
}

function encodeCursor(occurredAt: string, id: string): string {
  return Buffer.from(`${occurredAt}|${id}`).toString('base64url');
}

// PostgreSQL timestamptz text, e.g. 2026-12-15 10:00:00.123456+00
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/;

function decodeCursor(cursor: string | undefined): { occurredAt: string; id: string } | undefined {
  if (!cursor) return undefined;
  const [iso, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  if (!iso || !id || !CURSOR_TIME.test(iso) || !/^[0-9a-f-]{36}$/.test(id)) {
    throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
      errors: [{ field: 'cursor', code: 'INVALID' }],
    });
  }
  return { occurredAt: iso, id };
}
