import { Injectable } from '@nestjs/common';
import { ATTENDANCE_LIMITS, type AttendanceRate, type AttendanceStatus } from '@edu/shared';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type AttendanceRow,
  attendanceRecords,
  type CenterStudentRow,
  centerStudents,
  groupEnrollments,
  type GroupSessionRow,
  groupSessions,
  rooms,
  studyGroups,
} from './centers.schema.js';

export type NewMark = Pick<
  AttendanceRow,
  'sessionId' | 'studentId' | 'workspaceId' | 'status' | 'method' | 'checkedInAt' | 'markedByUserId'
>;

/** A student expected at a session: had a place in the group at some time during it. */
export interface ExpectedStudent {
  id: string;
  userId: string | null;
  fullName: string;
  number: number;
  holds: boolean;
}

const CAME: AttendanceStatus[] = ['PRESENT', 'LATE'];

/**
 * Attendance at a center's sessions and the students' cards (M5.6a). In the center's scope, except
 * `toClose`, which the worker runs for every center.
 */
@Injectable()
export class AttendanceRepository {
  /** The group's students who had a place at any time during the session, as M7.4 counts them. */
  async expected(tx: Tx, session: GroupSessionRow): Promise<ExpectedStudent[]> {
    return tx
      .select({
        id: centerStudents.id,
        userId: centerStudents.userId,
        fullName: centerStudents.fullName,
        number: centerStudents.studentNumber,
        holds: sql<boolean>`bool_or(${groupEnrollments.status} = 'ACTIVE')`,
      })
      .from(groupEnrollments)
      .innerJoin(centerStudents, eq(centerStudents.id, groupEnrollments.studentId))
      .where(
        and(
          eq(groupEnrollments.groupId, session.groupId),
          lt(groupEnrollments.startedAt, session.endsAt),
          or(isNull(groupEnrollments.endedAt), gt(groupEnrollments.endedAt, session.startsAt)),
        ),
      )
      .groupBy(centerStudents.id);
  }

  async records(tx: Tx, sessionId: string): Promise<AttendanceRow[]> {
    return tx.select().from(attendanceRecords).where(eq(attendanceRecords.sessionId, sessionId));
  }

  async record(tx: Tx, sessionId: string, studentId: string): Promise<AttendanceRow | undefined> {
    const [row] = await tx
      .select()
      .from(attendanceRecords)
      .where(
        and(eq(attendanceRecords.sessionId, sessionId), eq(attendanceRecords.studentId, studentId)),
      );
    return row;
  }

  /** Marks a student, or changes their mark. */
  async put(tx: Tx, mark: NewMark): Promise<AttendanceRow> {
    const [row] = await tx
      .insert(attendanceRecords)
      .values(mark)
      .onConflictDoUpdate({
        target: [attendanceRecords.sessionId, attendanceRecords.studentId],
        set: {
          status: mark.status,
          method: mark.method,
          checkedInAt: mark.checkedInAt,
          markedByUserId: mark.markedByUserId,
        },
      })
      .returning();
    return row;
  }

  /** Marks only those not marked yet: what the worker adds never replaces a person's mark. */
  async addMissing(tx: Tx, marks: NewMark[]): Promise<number> {
    if (!marks.length) return 0;
    const rows = await tx
      .insert(attendanceRecords)
      .values(marks)
      .onConflictDoNothing()
      .returning({ studentId: attendanceRecords.studentId });
    return rows.length;
  }

  async clear(tx: Tx, sessionId: string, studentId: string): Promise<void> {
    await tx
      .delete(attendanceRecords)
      .where(
        and(eq(attendanceRecords.sessionId, sessionId), eq(attendanceRecords.studentId, studentId)),
      );
  }

  async closed(tx: Tx, sessionId: string, at: Date): Promise<void> {
    await tx
      .update(groupSessions)
      .set({ attendanceClosedAt: at })
      .where(eq(groupSessions.id, sessionId));
  }

  async roomName(tx: Tx, roomId: string | null): Promise<string | null> {
    if (!roomId) return null;
    const [row] = await tx.select({ name: rooms.name }).from(rooms).where(eq(rooms.id, roomId));
    return row?.name ?? null;
  }

  /** The group's sessions that are over, latest first, with how many came and how many did not. */
  async recent(tx: Tx, groupId: string, limit: number) {
    const came = CAME;
    return tx
      .select({
        id: groupSessions.id,
        startsAt: groupSessions.startsAt,
        online: sql<boolean>`${groupSessions.liveStartedAt} is not null`,
        marked: sql<number>`count(${attendanceRecords.studentId})::int`,
        came: sql<number>`count(*) filter (where ${inArray(attendanceRecords.status, came)})::int`,
        absent: sql<number>`count(*) filter (where ${eq(attendanceRecords.status, 'ABSENT')})::int`,
      })
      .from(groupSessions)
      .leftJoin(attendanceRecords, eq(attendanceRecords.sessionId, groupSessions.id))
      .where(
        and(
          eq(groupSessions.groupId, groupId),
          lte(groupSessions.endsAt, sql`now()`),
          isNull(groupSessions.cancelledAt),
        ),
      )
      .groupBy(groupSessions.id)
      .orderBy(desc(groupSessions.startsAt))
      .limit(limit);
  }

  // ---- Rates and the door (M5.6b) ----

  /** Each student's sessions came and counted in the group: "excused" does not count. */
  async studentRates(tx: Tx, groupId: string): Promise<Map<string, AttendanceRate>> {
    const rows = await tx
      .select({
        studentId: attendanceRecords.studentId,
        came: sql<number>`count(*) filter (where ${inArray(attendanceRecords.status, CAME)})::int`,
        counted: sql<number>`count(*) filter (where ${ne(attendanceRecords.status, 'EXCUSED')})::int`,
      })
      .from(attendanceRecords)
      .innerJoin(groupSessions, eq(groupSessions.id, attendanceRecords.sessionId))
      .where(eq(groupSessions.groupId, groupId))
      .groupBy(attendanceRecords.studentId);
    return new Map(rows.map((r) => [r.studentId, { came: r.came, counted: r.counted }]));
  }

  /** Each group's attendance as a whole. */
  async groupRates(tx: Tx, groupIds: string[]): Promise<Map<string, AttendanceRate>> {
    if (!groupIds.length) return new Map();
    const rows = await tx
      .select({
        groupId: groupSessions.groupId,
        came: sql<number>`count(*) filter (where ${inArray(attendanceRecords.status, CAME)})::int`,
        counted: sql<number>`count(*) filter (where ${ne(attendanceRecords.status, 'EXCUSED')})::int`,
      })
      .from(attendanceRecords)
      .innerJoin(groupSessions, eq(groupSessions.id, attendanceRecords.sessionId))
      .where(inArray(groupSessions.groupId, groupIds))
      .groupBy(groupSessions.groupId);
    return new Map(rows.map((r) => [r.groupId, { came: r.came, counted: r.counted }]));
  }

  /** A student's last marks in a group, latest first. */
  async studentMarks(tx: Tx, groupId: string, studentId: string, limit: number) {
    return tx
      .select({ startsAt: groupSessions.startsAt, status: attendanceRecords.status })
      .from(attendanceRecords)
      .innerJoin(groupSessions, eq(groupSessions.id, attendanceRecords.sessionId))
      .where(and(eq(groupSessions.groupId, groupId), eq(attendanceRecords.studentId, studentId)))
      .orderBy(desc(groupSessions.startsAt))
      .limit(limit);
  }

  /**
   * The branch's sessions at the door now: from an hour before their start until their end, of
   * groups that meet in person, with how many are expected and how many came.
   */
  async doorSessions(tx: Tx, branchId: string, now: Date) {
    const opens = new Date(now.getTime() + ATTENDANCE_LIMITS.opensBeforeMinutes * 60_000);
    return tx
      .select({
        session: groupSessions,
        group: { id: studyGroups.id, name: studyGroups.name },
        room: rooms.name,
        expected: sql<number>`(select count(distinct e.student_id)::int from group_enrollments e
          where e.group_id = ${groupSessions.groupId} and e.started_at < ${groupSessions.endsAt}
            and (e.ended_at is null or e.ended_at > ${groupSessions.startsAt}))`,
        came: sql<number>`(select count(*)::int from attendance_records a
          where a.session_id = ${groupSessions.id} and a.status in ('PRESENT', 'LATE'))`,
      })
      .from(groupSessions)
      .innerJoin(studyGroups, eq(studyGroups.id, groupSessions.groupId))
      .leftJoin(rooms, eq(rooms.id, groupSessions.roomId))
      .where(
        and(
          eq(studyGroups.branchId, branchId),
          isNull(groupSessions.cancelledAt),
          isNull(studyGroups.archivedAt),
          ne(studyGroups.mode, 'ONLINE'),
          lte(groupSessions.startsAt, opens),
          gt(groupSessions.endsAt, now),
        ),
      )
      .orderBy(asc(groupSessions.startsAt));
  }

  // ---- Students and their cards ----

  /** A student of the center by the number typed at the desk, or by the code of their card. */
  async studentByCode(tx: Tx, code: string): Promise<CenterStudentRow | undefined> {
    const byNumber = /^\d{1,9}$/.test(code);
    const [row] = await tx
      .select()
      .from(centerStudents)
      .where(
        byNumber
          ? eq(centerStudents.studentNumber, Number(code))
          : eq(centerStudents.cardCode, code),
      );
    return row;
  }

  async student(tx: Tx, id: string): Promise<CenterStudentRow | undefined> {
    const [row] = await tx.select().from(centerStudents).where(eq(centerStudents.id, id));
    return row;
  }

  /** The group's students now, by number, for a sheet of cards. */
  async groupCards(tx: Tx, groupId: string): Promise<CenterStudentRow[]> {
    return tx
      .select({ student: centerStudents })
      .from(groupEnrollments)
      .innerJoin(centerStudents, eq(centerStudents.id, groupEnrollments.studentId))
      .where(and(eq(groupEnrollments.groupId, groupId), eq(groupEnrollments.status, 'ACTIVE')))
      .orderBy(asc(centerStudents.studentNumber))
      .then((rows) => rows.map((r) => r.student));
  }

  // ---- For other modules (M5.6c): one student's own marks ----

  /** The center records of an account, in its own scope. */
  async ownRecords(tx: Tx, userId: string) {
    return tx
      .select({ id: centerStudents.id, workspaceId: centerStudents.workspaceId })
      .from(centerStudents)
      .where(eq(centerStudents.userId, userId));
  }

  /** A record's marks in every group, latest first; within `[start, end)` when given. */
  async marksOfStudent(tx: Tx, studentId: string, period?: { start: Date; end: Date }) {
    return tx
      .select({
        groupId: studyGroups.id,
        groupName: studyGroups.name,
        startsAt: groupSessions.startsAt,
        status: attendanceRecords.status,
      })
      .from(attendanceRecords)
      .innerJoin(groupSessions, eq(groupSessions.id, attendanceRecords.sessionId))
      .innerJoin(studyGroups, eq(studyGroups.id, groupSessions.groupId))
      .where(
        and(
          eq(attendanceRecords.studentId, studentId),
          period ? gte(groupSessions.startsAt, period.start) : undefined,
          period ? lt(groupSessions.startsAt, period.end) : undefined,
        ),
      )
      .orderBy(desc(groupSessions.startsAt));
  }

  /**
   * How an account's record in the scoped center came to the groups tied to a course; undefined
   * when it never had a place in one.
   */
  async courseMarks(tx: Tx, userId: string, courseId: string) {
    const own = tx
      .select({ id: centerStudents.id })
      .from(centerStudents)
      .where(eq(centerStudents.userId, userId));
    const [placed] = await tx
      .select({ id: groupEnrollments.id })
      .from(groupEnrollments)
      .innerJoin(studyGroups, eq(studyGroups.id, groupEnrollments.groupId))
      .where(and(eq(studyGroups.courseId, courseId), inArray(groupEnrollments.studentId, own)))
      .limit(1);
    if (!placed) return undefined;
    const [row] = await tx
      .select({
        held: sql<number>`count(*) filter (where ${ne(attendanceRecords.status, 'EXCUSED')})::int`,
        attended: sql<number>`count(*) filter (where ${inArray(attendanceRecords.status, CAME)})::int`,
        late: sql<number>`count(*) filter (where ${eq(attendanceRecords.status, 'LATE')})::int`,
        absent: sql<number>`count(*) filter (where ${eq(attendanceRecords.status, 'ABSENT')})::int`,
      })
      .from(attendanceRecords)
      .innerJoin(groupSessions, eq(groupSessions.id, attendanceRecords.sessionId))
      .innerJoin(studyGroups, eq(studyGroups.id, groupSessions.groupId))
      .where(and(eq(studyGroups.courseId, courseId), inArray(attendanceRecords.studentId, own)));
    return row;
  }

  // ---- The worker: every center, in the platform's scope ----

  /** Sessions whose attendance is due to close: ended a while ago, and not too long ago. */
  async toClose(tx: Tx, now: Date, limit: number) {
    const until = new Date(now.getTime() - ATTENDANCE_LIMITS.closeAfterMinutes * 60_000);
    const from = new Date(now.getTime() - ATTENDANCE_LIMITS.closeWithinDays * 86_400_000);
    return tx
      .select({ id: groupSessions.id, workspaceId: groupSessions.workspaceId })
      .from(groupSessions)
      .where(
        and(
          isNull(groupSessions.attendanceClosedAt),
          isNull(groupSessions.cancelledAt),
          // One still open online waits: its visits are not all in yet.
          or(isNull(groupSessions.liveOpenedAt), isNotNull(groupSessions.liveEndedAt)),
          lte(groupSessions.endsAt, until),
          gt(groupSessions.endsAt, from),
        ),
      )
      .orderBy(asc(groupSessions.endsAt))
      .limit(limit);
  }
}
