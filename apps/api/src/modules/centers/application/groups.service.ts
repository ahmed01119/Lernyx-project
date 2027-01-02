import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  GROUP_LIMITS,
  GROUP_LIVE_LIMITS,
  type GroupDetail,
  type GroupList,
  type GroupOptions,
  type groupListQuerySchema,
  type groupSchema,
  type GroupSlot,
  type groupSlotsSchema,
  type GroupSummary,
  type ScheduleConflict,
  type Timetable,
  type timetableQuerySchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { isExclusionViolation } from '../../../database/errors.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { TaxonomyRepository } from '../../taxonomy/infrastructure/taxonomy.repository.js';
import { sessionState } from '../domain/session-live.js';
import type { ActingMember } from '../../workspaces/application/acting-member.js';
import { CenterPaymentsService } from './center-payments.service.js';
import { center, seesAll } from './center-member.js';
import { WaitlistEngine } from './waitlist-engine.js';
import {
  TEACHING_USAGE,
  type TeachingUsage,
} from '../../workspaces/application/teaching-usage.port.js';
import { WorkspaceTeam } from '../../workspaces/application/workspace-team.js';
import type { RoomRow, StudyGroupRow } from '../infrastructure/centers.schema.js';
import { BranchRepository } from '../infrastructure/branch.repository.js';
import {
  type GroupFields,
  GroupRepository,
  type SlotFields,
} from '../infrastructure/group.repository.js';
import { AttendanceRepository } from '../infrastructure/attendance.repository.js';
import { EnrollmentRepository } from '../infrastructure/enrollment.repository.js';

type GroupInput = z.output<typeof groupSchema>;
type SlotsInput = z.output<typeof groupSlotsSchema>;
type ListQuery = z.output<typeof groupListQuerySchema>;
type TimetableQuery = z.output<typeof timetableQuerySchema>;

const groupMissing = () => new AppError('GROUP_NOT_FOUND', HttpStatus.NOT_FOUND);
const invalid = (field: string, code = 'INVALID') =>
  new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, { errors: [{ field, code }] });

/**
 * A center's groups and their weekly timetable (M5.3, D98). Holders of `centers.group.view_all`
 * see every group; any other member sees the groups they teach. Holders of `centers.group.manage`
 * create and change groups, and of `centers.schedule.manage` their weekly slots (the controller
 * checks). A room or a teacher is never booked twice: the slots are checked before the sessions
 * are made, and the database refuses a clash that slips past (two saves at once).
 */
@Injectable()
export class GroupsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: GroupRepository,
    private readonly branches: BranchRepository,
    private readonly team: WorkspaceTeam,
    private readonly accounts: AccountDirectory,
    private readonly taxonomy: TaxonomyRepository,
    private readonly audit: AuditLogWriter,
    private readonly enrollments: EnrollmentRepository,
    private readonly waitlist: WaitlistEngine,
    private readonly attendance: AttendanceRepository,
    @Inject(TEACHING_USAGE) private readonly teaching: TeachingUsage,
    private readonly payments: CenterPaymentsService,
  ) {}

  async list(query: ListQuery): Promise<GroupList> {
    const member = center();
    return this.database.transaction(async (tx) => {
      const rows = await this.repo.list(tx, member.workspaceId, {
        ...query,
        teacherUserId: seesAll(member) ? query.teacherUserId : member.userId,
      });
      return { groups: await this.summaries(tx, rows) };
    });
  }

  /** The teachers and courses the group form offers, to those who arrange or see all groups. */
  async options(): Promise<GroupOptions> {
    const member = center();
    if (!seesAll(member) && !member.permissions.includes('centers.group.manage')) {
      throw new AppError('PERMISSION_DENIED', HttpStatus.FORBIDDEN);
    }
    return this.database.transaction(async (tx) => {
      const teachers = await this.team.activeTeachers(tx);
      const names = await this.accounts.findMany(
        tx,
        teachers.map((t) => t.userId),
      );
      const courses = await this.teaching.recentCourses(tx, 200);
      return {
        teachers: teachers
          .map((t) => ({ ...t, fullName: names.get(t.userId)?.fullName ?? '' }))
          .sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar')),
        courses: courses.map((c) => ({ id: c.id, title: c.title })),
      };
    });
  }

  async detail(id: string): Promise<GroupDetail> {
    const member = center();
    return this.database.transaction((tx) => this.detailIn(tx, member, id));
  }

  async create(input: GroupInput): Promise<GroupDetail> {
    const member = center();
    return this.write(async (tx) => {
      const academicYearId = await this.taxonomy.currentAcademicYearId(tx);
      if (!academicYearId) throw new AppError('NO_ACADEMIC_YEAR', HttpStatus.CONFLICT);
      await this.check(tx, member.workspaceId, input);
      const row = await this.repo.insert(tx, {
        ...fields(input),
        workspaceId: member.workspaceId,
        academicYearId,
      });
      await this.record(tx, 'centers.group.create', row.id, { name: row.name });
      return this.detailIn(tx, member, row.id);
    });
  }

  /**
   * Changes a group. Its slots follow a new room or branch, and its sessions still to come are
   * made again, so a new teacher or room is checked for clashes like new slots.
   */
  async update(id: string, input: GroupInput): Promise<GroupDetail> {
    const member = center();
    return this.write(async (tx) => {
      await this.repo.lockTimetable(tx, member.workspaceId);
      const before = await this.open(tx, member.workspaceId, id);
      await this.check(tx, member.workspaceId, input);
      // Places are taken under the same lock: none can slip in past a smaller capacity.
      const enrolled = (await this.enrollments.activeCounts(tx, [id])).get(id) ?? 0;
      if (input.capacity < enrolled) throw invalid('capacity', 'BELOW_ENROLLED');
      // Dues fallen due keep the price they fell due at (M5.8).
      if (
        before.pricePiasters !== input.pricePiasters ||
        before.paymentType !== input.paymentType
      ) {
        await this.payments.sync(tx, member.workspaceId, { groupId: id });
      }
      await this.repo.update(tx, member.workspaceId, id, fields(input));
      if (before.branchId !== input.branchId || before.mode !== input.mode) {
        await this.repo.moveSlots(tx, id, null, input.roomId);
      } else if (before.roomId !== input.roomId) {
        await this.repo.moveSlots(tx, id, before.roomId, input.roomId);
      }
      await this.remake(tx, id);
      // A larger capacity offers its new places to those waiting.
      const updated = await this.repo.find(tx, member.workspaceId, id);
      if (updated) await this.waitlist.fill(tx, updated);
      await this.audit.record(tx, {
        action: 'centers.group.update',
        entityType: 'group',
        entityId: id,
        before: { name: before.name },
        after: { name: input.name },
      });
      return this.detailIn(tx, member, id);
    });
  }

  /** Replaces the weekly slots; sessions already held stay, those to come are made again. */
  async setSlots(id: string, input: SlotsInput): Promise<GroupDetail> {
    const member = center();
    return this.write(async (tx) => {
      await this.repo.lockTimetable(tx, member.workspaceId);
      const group = await this.open(tx, member.workspaceId, id);
      const slots: SlotFields[] = input.slots.map((s) => ({
        weekday: s.weekday,
        startMinute: s.startMinute,
        durationMinutes: s.durationMinutes,
        roomId: group.mode === 'ONLINE' ? null : (s.roomId ?? group.roomId),
      }));
      const used = await this.repo.rooms(
        tx,
        slots.map((s) => s.roomId),
      );
      slots.forEach((s, i) => {
        const room = s.roomId ? used.get(s.roomId) : undefined;
        if (s.roomId && (!room || room.archivedAt || room.branchId !== group.branchId)) {
          throw invalid(`slots.${i}.roomId`);
        }
      });
      await this.repo.replaceSlots(tx, group, slots);
      await this.remake(tx, id);
      await this.record(tx, 'centers.group.schedule', id, {
        name: group.name,
        slots: slots.length,
      });
      return this.detailIn(tx, member, id);
    });
  }

  /** Archives a group, dropping its sessions to come, or brings it back with them. */
  async setArchived(id: string, archived: boolean): Promise<GroupDetail> {
    const member = center();
    return this.write(async (tx) => {
      await this.repo.lockTimetable(tx, member.workspaceId);
      const group = await this.repo.find(tx, member.workspaceId, id);
      if (!group) throw groupMissing();
      if (!!group.archivedAt !== archived) {
        await this.repo.update(tx, member.workspaceId, id, {
          archivedAt: archived ? new Date() : null,
        });
        if (archived) await this.repo.dropFutureSessions(tx, id);
        else {
          await this.remake(tx, id);
          await this.waitlist.fill(tx, { ...group, archivedAt: null });
        }
        await this.record(tx, archived ? 'centers.group.archive' : 'centers.group.restore', id, {
          name: group.name,
        });
      }
      return this.detailIn(tx, member, id);
    });
  }

  /**
   * One week of sessions (Saturday to Friday, Cairo). Members who do not see every group see
   * their own teaching only, as does anyone asking for `mine`.
   */
  async timetable(query: TimetableQuery): Promise<Timetable> {
    const member = center();
    return this.database.transaction(async (tx) => {
      const weekStart = await this.repo.weekStart(tx, query.week);
      const rows = await this.repo.week(tx, member.workspaceId, weekStart, {
        branchId: query.branchId,
        roomId: query.roomId,
        teacherUserId: query.mine || !seesAll(member) ? member.userId : query.teacherUserId,
      });
      const names = await this.accounts.findMany(
        tx,
        rows.map((r) => r.teacherUserId),
      );
      return {
        weekStart,
        entries: rows.map((r) => ({
          sessionId: r.sessionId,
          groupId: r.groupId,
          groupName: r.groupName,
          teacher: {
            userId: r.teacherUserId,
            fullName: names.get(r.teacherUserId)?.fullName ?? '',
          },
          subjectId: r.subjectId,
          gradeLevelId: r.gradeLevelId,
          branchId: r.branchId,
          room: r.roomId ? { id: r.roomId, name: r.roomName ?? '' } : null,
          mode: r.mode,
          kind: r.kind,
          cancelled: r.cancelled,
          startsAt: r.startsAt.toISOString(),
          endsAt: r.endsAt.toISOString(),
        })),
      };
    });
  }

  // ---- Helpers ----

  /** Makes the sessions to come follow the slots, refusing any clash. */
  private async remake(tx: Tx, groupId: string): Promise<void> {
    await this.repo.dropFutureSessions(tx, groupId);
    await this.repo.followTeacher(tx, groupId);
    const clash = await this.repo.firstClash(tx, groupId);
    if (clash) {
      const details: ScheduleConflict = {
        kind: clash.kind,
        groupName: clash.groupName,
        startsAt: clash.startsAt.toISOString(),
      };
      throw new AppError('SCHEDULE_CONFLICT', HttpStatus.CONFLICT, { extensions: { ...details } });
    }
    await this.repo.makeSessions(tx, groupId);
  }

  /** Runs a change; a clash the database caught (two saves at once) answers SCHEDULE_CONFLICT. */
  private async write<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.database.transaction(fn);
    } catch (error) {
      if (isExclusionViolation(error)) {
        throw new AppError('SCHEDULE_CONFLICT', HttpStatus.CONFLICT);
      }
      throw error;
    }
  }

  /** The teacher, subject, grade, branch, room and course of a group must be the center's own. */
  private async check(tx: Tx, workspaceId: string, input: GroupInput): Promise<void> {
    if (!(await this.team.activeTeacherUserIds(tx)).has(input.teacherUserId)) {
      throw invalid('teacherUserId');
    }
    if (!(await this.taxonomy.isActiveSubject(tx, input.subjectId))) throw invalid('subjectId');
    if (!(await this.taxonomy.isActiveGrade(tx, input.gradeLevelId))) {
      throw invalid('gradeLevelId');
    }
    const branch = await this.branches.find(tx, workspaceId, input.branchId);
    if (!branch || branch.archivedAt) throw invalid('branchId');
    if (input.roomId) {
      const room = await this.branches.findRoom(tx, workspaceId, input.roomId);
      if (!room || room.archivedAt || room.branchId !== branch.id) throw invalid('roomId');
    }
    if (input.courseId && !(await this.teaching.coursesById(tx, [input.courseId])).size) {
      throw invalid('courseId');
    }
  }

  /** An open group the member may see. */
  private async open(tx: Tx, workspaceId: string, id: string): Promise<StudyGroupRow> {
    const group = await this.repo.find(tx, workspaceId, id);
    if (!group) throw groupMissing();
    if (group.archivedAt) throw new AppError('GROUP_ARCHIVED', HttpStatus.CONFLICT);
    return group;
  }

  private async detailIn(tx: Tx, member: ActingMember, id: string): Promise<GroupDetail> {
    const group = await this.repo.find(tx, member.workspaceId, id);
    if (!group || (!seesAll(member) && group.teacherUserId !== member.userId)) {
      throw groupMissing();
    }
    const [summary] = await this.summaries(tx, [group]);
    const upcoming = await this.repo.upcoming(tx, id, GROUP_LIMITS.upcoming);
    const rooms = await this.repo.rooms(
      tx,
      upcoming.map((s) => s.roomId),
    );
    const usedRooms = new Map<string, GroupSlot['room']>();
    for (const slot of summary.slots) if (slot.room) usedRooms.set(slot.room.id, slot.room);
    if (summary.room) usedRooms.set(summary.room.id, summary.room);
    // Cancellations and make-ups (M5.7): who cancelled, and which session stands for which.
    const links = await this.repo.makeupLinks(tx, upcoming);
    const cancellers = await this.accounts.findMany(
      tx,
      upcoming.flatMap((s) => (s.cancelledByUserId ? [s.cancelledByUserId] : [])),
    );
    const untold = upcoming.some((s) => s.cancelledAt) ? await this.repo.withoutAccount(tx, id) : 0;
    return {
      ...summary,
      upcoming: upcoming.map((s) => ({
        id: s.id,
        startsAt: s.startsAt.toISOString(),
        endsAt: s.endsAt.toISOString(),
        room: s.roomId ? { id: s.roomId, name: rooms.get(s.roomId)?.name ?? '' } : null,
        live: sessionState(s) === 'LIVE',
        kind: s.kind,
        cancelled: s.cancelledAt
          ? {
              at: s.cancelledAt.toISOString(),
              by: cancellers.get(s.cancelledByUserId!)?.fullName ?? '',
              reason: s.cancelReason,
            }
          : null,
        makeup: links.makeups.get(s.id) ?? null,
        makeupFor: s.makeupForId ? (links.origins.get(s.makeupForId) ?? null) : null,
        ...(s.cancelledAt ? { untold } : {}),
      })),
      recentOnline: (await this.repo.recentOnline(tx, id, GROUP_LIVE_LIMITS.recent)).map((s) => ({
        id: s.id,
        startsAt: s.startsAt.toISOString(),
      })),
      recent: (await this.attendance.recent(tx, id, GROUP_LIMITS.recent)).map((s) => ({
        id: s.id,
        startsAt: s.startsAt.toISOString(),
        online: s.online,
        taken: s.marked > 0,
        came: s.came,
        absent: s.absent,
      })),
      remainingSessions: await this.repo.remaining(tx, id),
      seatWarnings: [...usedRooms.values()].filter(
        (r): r is NonNullable<typeof r> => !!r && r.seats < group.capacity,
      ),
    };
  }

  private async summaries(tx: Tx, rows: StudyGroupRow[]): Promise<GroupSummary[]> {
    const ids = rows.map((g) => g.id);
    const slots = await this.repo.slots(tx, ids);
    const rooms = await this.repo.rooms(tx, [
      ...rows.map((g) => g.roomId),
      ...slots.map((s) => s.roomId),
    ]);
    const branchNames = await this.repo.branchNames(
      tx,
      rows.map((g) => g.branchId),
    );
    const names = await this.accounts.findMany(
      tx,
      rows.map((g) => g.teacherUserId),
    );
    const courses = await this.teaching.coursesById(
      tx,
      rows.map((g) => g.courseId).filter((c): c is string => !!c),
    );
    const next = await this.repo.nextSessions(tx, ids);
    const enrolled = await this.enrollments.activeCounts(tx, ids);
    const rates = await this.attendance.groupRates(tx, ids);
    return rows.map((g) => ({
      id: g.id,
      name: g.name,
      teacher: { userId: g.teacherUserId, fullName: names.get(g.teacherUserId)?.fullName ?? '' },
      subjectId: g.subjectId,
      gradeLevelId: g.gradeLevelId,
      branch: { id: g.branchId, name: branchNames.get(g.branchId) ?? '' },
      room: roomRef(rooms, g.roomId),
      capacity: g.capacity,
      enrolledCount: enrolled.get(g.id) ?? 0,
      mode: g.mode,
      paymentType: g.paymentType,
      pricePiasters: g.pricePiasters,
      course: g.courseId ? { id: g.courseId, title: courses.get(g.courseId)?.title ?? '' } : null,
      listed: g.listed,
      academicYearId: g.academicYearId,
      archivedAt: g.archivedAt?.toISOString() ?? null,
      slots: slots
        .filter((s) => s.groupId === g.id)
        .map((s) => ({
          id: s.id,
          weekday: s.weekday,
          startMinute: s.startMinute,
          durationMinutes: s.durationMinutes,
          room: roomRef(rooms, s.roomId),
        })),
      nextSessionAt: next.get(g.id)?.toISOString() ?? null,
      attendance: (rates.get(g.id)?.counted ?? 0) > 0 ? rates.get(g.id)! : null,
    }));
  }

  private record(
    tx: Tx,
    action: string,
    entityId: string,
    after: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record(tx, { action, entityType: 'group', entityId, after });
  }
}

function fields(input: GroupInput): Omit<GroupFields, 'workspaceId' | 'academicYearId'> {
  return {
    name: input.name,
    teacherUserId: input.teacherUserId,
    subjectId: input.subjectId,
    gradeLevelId: input.gradeLevelId,
    branchId: input.branchId,
    roomId: input.roomId,
    capacity: input.capacity,
    mode: input.mode,
    paymentType: input.paymentType,
    pricePiasters: input.pricePiasters,
    courseId: input.courseId,
    listed: input.listed,
  };
}

function roomRef(rooms: Map<string, RoomRow>, id: string | null) {
  const room = id ? rooms.get(id) : undefined;
  return room ? { id: room.id, name: room.name, seats: room.seats } : null;
}
