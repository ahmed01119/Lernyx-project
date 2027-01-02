import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AddSessionRequest,
  type CancelDayRequest,
  type DaySessions,
  type GroupDetail,
  type NotificationKind,
  type NotificationParams,
  type ScheduleConflict,
  SESSION_CHANGE_LIMITS,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { isExclusionViolation } from '../../../database/errors.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { FamilyLookup } from '../../family/application/family-lookup.js';
import { Notifier } from '../../notifications/application/notifier.js';
import type { ActingMember } from '../../workspaces/application/acting-member.js';
import { BranchRepository } from '../infrastructure/branch.repository.js';
import type { GroupSessionRow, StudyGroupRow } from '../infrastructure/centers.schema.js';
import { GroupClassRepository } from '../infrastructure/group-class.repository.js';
import { GroupRepository } from '../infrastructure/group.repository.js';
import {
  SessionChangeRepository,
  type SessionClash,
} from '../infrastructure/session-change.repository.js';
import { center } from './center-member.js';
import { GroupsService } from './groups.service.js';

/** Who hears of a change to a group's sessions: its students with an account and their parents. */
interface Audience {
  students: string[];
  /** Each parent once, with the child whose page the notice opens. */
  parents: Map<string, string>;
}

const sessionMissing = () => new AppError('SESSION_NOT_FOUND', HttpStatus.NOT_FOUND);

/**
 * Cancelling a center's sessions, bringing one back, and make-ups or added sessions (M5.7), by
 * members who manage the timetable. A cancelled session is kept, so the weekly slots never make it
 * again, and frees its room and teacher. The group's students, their parents and its teacher are
 * told in the same transaction as the change.
 */
@Injectable()
export class SessionChangesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: SessionChangeRepository,
    private readonly groups: GroupRepository,
    private readonly classes: GroupClassRepository,
    private readonly branches: BranchRepository,
    private readonly family: FamilyLookup,
    private readonly notifier: Notifier,
    private readonly audit: AuditLogWriter,
    private readonly groupsService: GroupsService,
  ) {}

  /** Until the session starts, and before it is opened online or marked. */
  async cancel(sessionId: string, reason: string | null): Promise<GroupDetail> {
    const member = center();
    const groupId = await this.groupOfSession(member, sessionId);
    const audience = await this.audience(member, [groupId]);
    await this.write(async (tx) => {
      await this.groups.lockTimetable(tx, member.workspaceId);
      const { session, group } = await this.session(tx, member, sessionId);
      if (session.cancelledAt) throw new AppError('SESSION_CANCELLED', HttpStatus.CONFLICT);
      await this.checkNotStarted(tx, session);
      await this.cancelOne(tx, member, session, group, reason, audience.get(group.id)!);
    });
    return this.groupsService.detail(groupId);
  }

  /** A cancelled session back on, before its time, if its room and teacher are still free. */
  async restore(sessionId: string): Promise<GroupDetail> {
    const member = center();
    const groupId = await this.groupOfSession(member, sessionId);
    const audience = (await this.audience(member, [groupId])).get(groupId)!;
    await this.write(async (tx) => {
      await this.groups.lockTimetable(tx, member.workspaceId);
      const { session, group } = await this.session(tx, member, sessionId);
      if (!session.cancelledAt) throw new AppError('SESSION_NOT_CANCELLED', HttpStatus.CONFLICT);
      if (session.startsAt <= new Date()) {
        throw new AppError('SESSION_STARTED', HttpStatus.CONFLICT);
      }
      if (await this.repo.makeupOf(tx, session.id)) {
        throw new AppError('MAKEUP_EXISTS', HttpStatus.CONFLICT);
      }
      await this.refuseClash(tx, session);
      const restored = await this.repo.restore(tx, session.id);
      await this.record(tx, 'centers.session.restore', session.id, {
        group: group.name,
        startsAt: session.startsAt.toISOString(),
      });
      await this.tell(tx, member, group, audience, 'SESSION_RESTORED', restored, {
        dedupeKey: `restored:${session.id}:${Date.now()}`,
      });
    });
    return this.groupsService.detail(groupId);
  }

  /** A make-up in place of a cancelled session of the group, or an added session. */
  async add(groupId: string, input: AddSessionRequest): Promise<GroupDetail> {
    const member = center();
    const audience = (await this.audience(member, [groupId])).get(groupId);
    if (!audience) throw new AppError('GROUP_NOT_FOUND', HttpStatus.NOT_FOUND);
    await this.write(async (tx) => {
      await this.groups.lockTimetable(tx, member.workspaceId);
      const group = await this.groups.find(tx, member.workspaceId, groupId);
      if (!group || group.archivedAt) throw new AppError('GROUP_NOT_FOUND', HttpStatus.NOT_FOUND);
      const startsAt = await this.repo.cairoInstant(tx, input.date, input.startMinute);
      const now = new Date();
      const latest = new Date(now.getTime() + SESSION_CHANGE_LIMITS.aheadDays * 86_400_000);
      if (startsAt <= now || startsAt > latest) throw invalid('date');
      const endsAt = new Date(startsAt.getTime() + input.durationMinutes * 60_000);
      const roomId = await this.roomFor(tx, member, group, input.roomId);
      let replaced: GroupSessionRow | undefined;
      if (input.makeupForId) {
        const found = await this.classes.find(tx, input.makeupForId);
        if (!found || found.group.id !== group.id || !found.session.cancelledAt) {
          throw invalid('makeupForId');
        }
        if (await this.repo.makeupOf(tx, found.session.id)) {
          throw new AppError('MAKEUP_EXISTS', HttpStatus.CONFLICT);
        }
        replaced = found.session;
      }
      const at = { startsAt, endsAt, roomId, teacherUserId: group.teacherUserId };
      const clash = await this.repo.clash(tx, at);
      if (clash) throw conflict(clash);
      const added = await this.repo.insert(tx, {
        ...at,
        workspaceId: member.workspaceId,
        groupId: group.id,
        kind: replaced ? 'MAKEUP' : 'EXTRA',
        makeupForId: replaced?.id ?? null,
      });
      await this.record(tx, 'centers.session.add', added.id, {
        group: group.name,
        kind: added.kind,
        startsAt: added.startsAt.toISOString(),
        ...(replaced ? { replaces: replaced.startsAt.toISOString() } : {}),
      });
      await this.tell(
        tx,
        member,
        group,
        audience,
        replaced ? 'SESSION_MAKEUP' : 'SESSION_EXTRA',
        added,
        {
          dedupeKey: `added:${added.id}`,
          params: { room: roomId ? ((await this.roomName(tx, member, roomId)) ?? null) : null },
        },
      );
    });
    return this.groupsService.detail(groupId);
  }

  /** The branch's sessions on a day that may still be cancelled. */
  async day(branchId: string, date: string): Promise<DaySessions> {
    const member = center();
    return this.database.transaction(async (tx) => {
      await this.branchOf(tx, member, branchId);
      const rows = await this.repo.day(tx, branchId, date);
      return {
        date,
        sessions: rows.map((r) => ({
          id: r.session.id,
          group: { id: r.group.id, name: r.group.name },
          startsAt: r.session.startsAt.toISOString(),
          room: r.roomName,
        })),
      };
    });
  }

  /** Every session of a branch on a day (a holiday, a power cut), each told to its group. */
  async cancelDay(branchId: string, input: CancelDayRequest): Promise<{ cancelled: number }> {
    const member = center();
    const reason = input.reason ?? null;
    const groupIds = await this.database.transaction(async (tx) => {
      await this.branchOf(tx, member, branchId);
      return [...new Set((await this.repo.day(tx, branchId, input.date)).map((r) => r.group.id))];
    });
    const audience = await this.audience(member, groupIds);
    return this.write(async (tx) => {
      await this.groups.lockTimetable(tx, member.workspaceId);
      const rows = await this.repo.day(tx, branchId, input.date);
      for (const { session, group } of rows) {
        const people = audience.get(group.id) ?? { students: [], parents: new Map() };
        await this.cancelOne(tx, member, session, group, reason, people);
      }
      return { cancelled: rows.length };
    });
  }

  // ---- Helpers ----

  private async cancelOne(
    tx: Tx,
    member: ActingMember,
    session: GroupSessionRow,
    group: StudyGroupRow,
    reason: string | null,
    audience: Audience,
  ): Promise<void> {
    const at = new Date();
    const cancelled = await this.repo.cancel(tx, session.id, { userId: member.userId, reason, at });
    await this.record(tx, 'centers.session.cancel', session.id, {
      group: group.name,
      startsAt: session.startsAt.toISOString(),
      reason,
    });
    await this.tell(tx, member, group, audience, 'SESSION_CANCELLED', cancelled, {
      dedupeKey: `cancelled:${session.id}:${at.getTime()}`,
      params: { reason },
    });
  }

  /** To the group's students and their parents, and to its teacher unless they made the change. */
  private async tell(
    tx: Tx,
    member: ActingMember,
    group: StudyGroupRow,
    audience: Audience,
    kind: NotificationKind,
    session: GroupSessionRow,
    extra: { dedupeKey: string; params?: NotificationParams },
  ): Promise<void> {
    const params = { group: group.name, at: session.startsAt.toISOString(), ...extra.params };
    const base = { kind, params, dedupeKey: extra.dedupeKey };
    await this.notifier.notify(tx, audience.students, member.workspaceId, {
      ...base,
      link: '/learn',
    });
    for (const [parent, child] of audience.parents) {
      await this.notifier.notify(tx, [parent], member.workspaceId, {
        ...base,
        link: `/family/${child}`,
      });
    }
    if (group.teacherUserId !== member.userId) {
      await this.notifier.notify(tx, [group.teacherUserId], member.workspaceId, {
        ...base,
        link: `/w/{slug}/groups/${group.id}`,
      });
    }
  }

  /**
   * Each group's students with an account and their parents. Parents' links are seen by their two
   * people and the platform only, so they are read apart, before the change.
   */
  private async audience(member: ActingMember, groupIds: string[]): Promise<Map<string, Audience>> {
    const students = await this.database.transaction(async (tx) => {
      const found = new Map<string, string[]>();
      for (const id of groupIds) {
        if (await this.groups.find(tx, member.workspaceId, id)) found.set(id, []);
      }
      for (const [id, users] of await this.classes.accountsIn(tx, [...found.keys()])) {
        found.set(id, users);
      }
      return found;
    });
    const all = [...new Set([...students.values()].flat())];
    const parents = all.length
      ? await this.database.transaction((tx) => this.family.parentsOf(tx, all), {
          platformAdmin: true,
        })
      : new Map<string, string[]>();
    const out = new Map<string, Audience>();
    for (const [groupId, users] of students) {
      const byParent = new Map<string, string>();
      for (const child of users) {
        for (const parent of parents.get(child) ?? []) {
          if (!byParent.has(parent)) byParent.set(parent, child);
        }
      }
      out.set(groupId, { students: users, parents: byParent });
    }
    return out;
  }

  private async groupOfSession(member: ActingMember, sessionId: string): Promise<string> {
    return this.database.transaction(
      async (tx) => (await this.session(tx, member, sessionId)).group.id,
    );
  }

  private async session(tx: Tx, member: ActingMember, sessionId: string) {
    const found = await this.classes.find(tx, sessionId, true);
    if (!found || found.session.workspaceId !== member.workspaceId) throw sessionMissing();
    return found;
  }

  private async checkNotStarted(tx: Tx, session: GroupSessionRow): Promise<void> {
    if (
      session.startsAt <= new Date() ||
      session.liveOpenedAt ||
      (await this.repo.hasMarks(tx, session.id))
    ) {
      throw new AppError('SESSION_STARTED', HttpStatus.CONFLICT);
    }
  }

  private async refuseClash(tx: Tx, session: GroupSessionRow): Promise<void> {
    const clash = await this.repo.clash(tx, session, session.id);
    if (clash) throw conflict(clash);
  }

  /** Online groups have no room; others the one chosen, of the group's branch, or the usual. */
  private async roomFor(
    tx: Tx,
    member: ActingMember,
    group: StudyGroupRow,
    chosen: string | null | undefined,
  ): Promise<string | null> {
    if (group.mode === 'ONLINE') return null;
    const id = chosen ?? group.roomId;
    if (!id) return null;
    const room = await this.branches.findRoom(tx, member.workspaceId, id);
    if (!room || room.archivedAt || room.branchId !== group.branchId) throw invalid('roomId');
    return room.id;
  }

  private async roomName(tx: Tx, member: ActingMember, id: string) {
    return (await this.branches.findRoom(tx, member.workspaceId, id))?.name;
  }

  private async branchOf(tx: Tx, member: ActingMember, branchId: string): Promise<void> {
    const branch = await this.branches.find(tx, member.workspaceId, branchId);
    if (!branch || branch.archivedAt) throw new AppError('BRANCH_NOT_FOUND', HttpStatus.NOT_FOUND);
  }

  private record(tx: Tx, action: string, entityId: string, after: Record<string, unknown>) {
    return this.audit.record(tx, { action, entityType: 'group_session', entityId, after });
  }

  /** A clash two saves at once let through is caught by the database itself. */
  private async write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.database.transaction(fn);
    } catch (error) {
      if (isExclusionViolation(error)) throw new AppError('SCHEDULE_CONFLICT', HttpStatus.CONFLICT);
      throw error;
    }
  }
}

function conflict(clash: SessionClash): AppError {
  const details: ScheduleConflict = {
    kind: clash.kind,
    groupName: clash.groupName,
    startsAt: clash.startsAt.toISOString(),
  };
  return new AppError('SCHEDULE_CONFLICT', HttpStatus.CONFLICT, { extensions: { ...details } });
}

function invalid(field: string): AppError {
  return new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
    errors: [{ field, code: 'INVALID' }],
  });
}
