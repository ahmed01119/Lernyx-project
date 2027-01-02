import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AttendanceStatus,
  type BranchDoor,
  type CardSheet,
  type DoorResult,
  type DoorSession,
  type CheckInResult,
  type MyCards,
  type RollRow,
  type SessionRoll,
  type StudentCard,
} from '@edu/shared';
import { inArray } from 'drizzle-orm';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { type ActingMember } from '../../workspaces/application/acting-member.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import {
  arrivalStatus,
  countMarks,
  markWindow,
  rollLocksAt,
  rollOpensAt,
  rollState,
} from '../domain/attendance.js';
import {
  AttendanceRepository,
  type ExpectedStudent,
} from '../infrastructure/attendance.repository.js';
import type { AttendanceRow, CenterStudentRow } from '../infrastructure/centers.schema.js';
import { BranchRepository } from '../infrastructure/branch.repository.js';
import { EnrollmentRepository } from '../infrastructure/enrollment.repository.js';
import {
  GroupClassRepository,
  type SessionOfGroup,
} from '../infrastructure/group-class.repository.js';
import { GroupRepository } from '../infrastructure/group.repository.js';
import { center, seesAll } from './center-member.js';
import { CenterPaymentsService, seesPayments } from './center-payments.service.js';
import { EnrollmentService } from './enrollment.service.js';

const MARK = 'centers.attendance.mark';
const EDIT = 'centers.attendance.edit';
const REGISTER = 'centers.student.register';

/**
 * Attendance at a center's sessions (M5.6a, D127). Whoever sees the group sees its attendance; a
 * member who may mark (`centers.attendance.mark`) marks from an hour before the start until a day
 * after the end, and one who may edit (`centers.attendance.edit`) at any time after. The desk types
 * a student's number, or (M5.6b) scans their card; coming in late is worked out from the time.
 */
@Injectable()
export class AttendanceService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: AttendanceRepository,
    private readonly sessions: GroupClassRepository,
    private readonly groups: GroupRepository,
    private readonly students: EnrollmentRepository,
    private readonly enrollment: EnrollmentService,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
    private readonly branches: BranchRepository,
    private readonly payments: CenterPaymentsService,
  ) {}

  async roll(sessionId: string): Promise<SessionRoll> {
    const member = center();
    return this.database.transaction(async (tx) =>
      this.rollOf(tx, member, await this.load(tx, member, sessionId)),
    );
  }

  /** Marks one student by hand, or changes their mark. */
  async mark(sessionId: string, studentId: string, status: AttendanceStatus): Promise<RollRow> {
    const member = center();
    return this.database.transaction(async (tx) => {
      const found = await this.load(tx, member, sessionId, true);
      const now = new Date();
      const late = this.checkMay(member, found, now);
      const student = await this.expectedOne(tx, found, studentId);
      const before = await this.repo.record(tx, sessionId, studentId);
      const came = status === 'PRESENT' || status === 'LATE';
      const record = await this.repo.put(tx, {
        sessionId,
        studentId,
        workspaceId: member.workspaceId,
        status,
        method: 'HAND',
        // The time they came in is known only while the session goes on.
        checkedInAt: came
          ? (before?.checkedInAt ?? (now < found.session.endsAt ? now : null))
          : null,
        markedByUserId: member.userId,
      });
      if (late) await this.noteEdit(tx, found, student, before?.status ?? null, status);
      return this.rowOf(student, record, await this.names(tx, [record]));
    });
  }

  /** Takes a mark away, as if never marked. */
  async clear(sessionId: string, studentId: string): Promise<void> {
    const member = center();
    await this.database.transaction(async (tx) => {
      const found = await this.load(tx, member, sessionId, true);
      const late = this.checkMay(member, found, new Date());
      const before = await this.repo.record(tx, sessionId, studentId);
      if (!before) return;
      await this.repo.clear(tx, sessionId, studentId);
      if (late) {
        const student = await this.expectedOne(tx, found, studentId);
        await this.noteEdit(tx, found, student, before.status, null);
      }
    });
  }

  /** The desk types a student's number (or scans the card): in, on time or late. */
  async checkIn(sessionId: string, code: string): Promise<CheckInResult> {
    const member = center();
    return this.database.transaction(async (tx) => {
      const found = await this.load(tx, member, sessionId, true);
      const now = new Date();
      // Only at the door: after the end, the list is marked by hand.
      if (rollState(found.session, now) !== 'OPEN') {
        throw new AppError('ATTENDANCE_NOT_OPEN', HttpStatus.CONFLICT);
      }
      this.checkMay(member, found, now);
      const byCode = await this.repo.studentByCode(tx, code);
      if (!byCode) throw new AppError('STUDENT_NOT_FOUND', HttpStatus.NOT_FOUND);
      const student = (await this.repo.expected(tx, found.session)).find((s) => s.id === byCode.id);
      if (!student) {
        throw new AppError('STUDENT_NOT_IN_GROUP', HttpStatus.CONFLICT, {
          extensions: { name: byCode.fullName, number: byCode.studentNumber },
        });
      }
      const { record, already } = await this.arrive(tx, member, found, student.id, code, now);
      return { row: this.rowOf(student, record, await this.names(tx, [record])), already };
    });
  }

  // ---- The door (M5.6b) ----

  /** The branch's sessions at the door now, for the screen by the entrance. */
  async door(branchId: string): Promise<BranchDoor> {
    const member = this.atDoor();
    return this.database.transaction(async (tx) => {
      const branch = await this.branchOf(tx, member, branchId);
      const sessions = await this.repo.doorSessions(tx, branchId, new Date());
      return { branch: { id: branch.id, name: branch.name }, sessions: sessions.map(doorSession) };
    });
  }

  /**
   * A number or a card at the branch's door: the student's session there now, the nearest to its
   * start when they have two, marked as come, on time or late.
   */
  async doorCheckIn(branchId: string, code: string): Promise<DoorResult> {
    const member = this.atDoor();
    return this.database.transaction(async (tx) => {
      await this.branchOf(tx, member, branchId);
      const now = new Date();
      const byCode = await this.repo.studentByCode(tx, code);
      if (!byCode) throw new AppError('STUDENT_NOT_FOUND', HttpStatus.NOT_FOUND);
      const theirs: DoorRow[] = [];
      for (const row of await this.repo.doorSessions(tx, branchId, now)) {
        const expected = await this.repo.expected(tx, row.session);
        if (expected.some((s) => s.id === byCode.id)) theirs.push(row);
      }
      if (!theirs.length) {
        throw new AppError('NO_SESSION_NOW', HttpStatus.CONFLICT, {
          extensions: { name: byCode.fullName, number: byCode.studentNumber },
        });
      }
      const gap = (r: DoorRow) => Math.abs(r.session.startsAt.getTime() - now.getTime());
      const chosen = theirs.reduce((a, b) => (gap(b) < gap(a) ? b : a));
      const found = (await this.sessions.find(tx, chosen.session.id, true))!;
      const { record, already } = await this.arrive(tx, member, found, byCode.id, code, now);
      return {
        already,
        status: record.status as 'PRESENT' | 'LATE',
        student: { id: byCode.id, name: byCode.fullName, number: byCode.studentNumber },
        session: doorSession({ ...chosen, came: chosen.came + (already ? 0 : 1) }),
        // A note for the desk (M5.8): never a reason to turn the student away.
        owedPiasters: seesPayments(member)
          ? (await this.payments.balance(tx, member, byCode.id)).owedPiasters
          : null,
      };
    });
  }

  /** Marks a student come, unless they already are. */
  private async arrive(
    tx: Tx,
    member: ActingMember,
    { session }: SessionOfGroup,
    studentId: string,
    code: string,
    now: Date,
  ): Promise<{ record: AttendanceRow; already: boolean }> {
    const before = await this.repo.record(tx, session.id, studentId);
    if (before && (before.status === 'PRESENT' || before.status === 'LATE')) {
      return { record: before, already: true };
    }
    const record = await this.repo.put(tx, {
      sessionId: session.id,
      studentId,
      workspaceId: member.workspaceId,
      status: arrivalStatus(session, now),
      method: /^\d+$/.test(code) ? 'NUMBER' : 'CARD',
      checkedInAt: now,
      markedByUserId: member.userId,
    });
    return { record, already: false };
  }

  /** The door is for those who mark attendance and see every group: the desk, the manager. */
  private atDoor(): ActingMember {
    const member = center();
    if (!seesAll(member) || !(has(member, MARK) || has(member, EDIT))) {
      throw new AppError('PERMISSION_DENIED', HttpStatus.FORBIDDEN);
    }
    return member;
  }

  private async branchOf(tx: Tx, member: ActingMember, id: string) {
    const branch = await this.branches.find(tx, member.workspaceId, id);
    if (!branch) throw new AppError('BRANCH_NOT_FOUND', HttpStatus.NOT_FOUND);
    return branch;
  }

  // ---- Cards ----

  /** The cards of the group's students now, to print. */
  async groupCards(groupId: string): Promise<CardSheet> {
    const member = center();
    this.need(member, REGISTER);
    return this.database.transaction(async (tx) => {
      const group = await this.groups.find(tx, member.workspaceId, groupId);
      if (!group) throw new AppError('GROUP_NOT_FOUND', HttpStatus.NOT_FOUND);
      return {
        center: await this.sessions.centerName(tx, member.workspaceId),
        group: group.name,
        cards: (await this.repo.groupCards(tx, groupId)).map(cardOf),
      };
    });
  }

  async studentCard(studentId: string): Promise<CardSheet> {
    const member = center();
    this.need(member, REGISTER);
    return this.database.transaction(async (tx) => ({
      center: await this.sessions.centerName(tx, member.workspaceId),
      group: null,
      cards: [cardOf(await this.studentOf(tx, studentId))],
    }));
  }

  /** A new card for a lost one: the old QR stops working; the number stays. */
  async renewCard(studentId: string): Promise<CardSheet> {
    const member = center();
    this.need(member, REGISTER);
    return this.database.transaction(async (tx) => {
      await this.studentOf(tx, studentId);
      const renewed = (await this.students.renewCard(tx, studentId))!;
      await this.audit.record(tx, {
        action: 'centers.student.card_renew',
        entityType: 'center_student',
        entityId: studentId,
        after: { number: renewed.studentNumber },
      });
      return {
        center: await this.sessions.centerName(tx, member.workspaceId),
        group: null,
        cards: [cardOf(renewed)],
      };
    });
  }

  /** The student's own cards, one for each center that has them, for their phone. */
  async myCards(): Promise<MyCards> {
    return this.enrollment.asStudent(async (tx, records) => {
      if (!records.length) return { cards: [] };
      const centers = await tx
        .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
        .from(workspaces)
        .where(
          inArray(
            workspaces.id,
            records.map((r) => r.workspaceId),
          ),
        );
      const cards: MyCards['cards'] = [];
      for (const record of records) {
        const owner = centers.find((c) => c.id === record.workspaceId);
        if (!owner) continue;
        await setWorkspaceScope(tx, record.workspaceId);
        const student = await this.repo.student(tx, record.id);
        if (!student) continue;
        cards.push({
          center: { slug: owner.slug, name: owner.name },
          number: student.studentNumber,
          code: student.cardCode,
          name: student.fullName,
        });
      }
      return { cards: cards.sort((a, b) => a.center.name.localeCompare(b.center.name, 'ar')) };
    });
  }

  // ---- Helpers ----

  /** A session of a group the member sees: they teach it, or see every group. */
  private async load(
    tx: Tx,
    member: ActingMember,
    id: string,
    lock = false,
  ): Promise<SessionOfGroup> {
    const found = await this.sessions.find(tx, id, lock);
    if (!found || (!seesAll(member) && !teaches(member, found))) {
      throw new AppError('SESSION_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    // A cancelled session has no attendance (M5.7).
    if (found.session.cancelledAt) throw new AppError('SESSION_CANCELLED', HttpStatus.CONFLICT);
    return found;
  }

  /** May mark now; true when it is past the day after, with the right to edit (audited). */
  private checkMay(member: ActingMember, { session }: SessionOfGroup, now: Date): boolean {
    const mayEdit = has(member, EDIT);
    if (!mayEdit && !has(member, MARK)) {
      throw new AppError('PERMISSION_DENIED', HttpStatus.FORBIDDEN);
    }
    const window = markWindow(session, now, mayEdit);
    if (window === 'NOT_OPEN') throw new AppError('ATTENDANCE_NOT_OPEN', HttpStatus.CONFLICT);
    if (window === 'LOCKED') throw new AppError('ATTENDANCE_LOCKED', HttpStatus.FORBIDDEN);
    return now > rollLocksAt(session);
  }

  private need(member: ActingMember, permission: string): void {
    if (!has(member, permission)) throw new AppError('PERMISSION_DENIED', HttpStatus.FORBIDDEN);
  }

  private async expectedOne(
    tx: Tx,
    { session }: SessionOfGroup,
    studentId: string,
  ): Promise<ExpectedStudent> {
    const student = (await this.repo.expected(tx, session)).find((s) => s.id === studentId);
    if (!student) throw new AppError('STUDENT_NOT_IN_GROUP', HttpStatus.CONFLICT);
    return student;
  }

  private async studentOf(tx: Tx, id: string): Promise<CenterStudentRow> {
    const student = await this.repo.student(tx, id);
    if (!student) throw new AppError('STUDENT_NOT_FOUND', HttpStatus.NOT_FOUND);
    return student;
  }

  private async noteEdit(
    tx: Tx,
    { session, group }: SessionOfGroup,
    student: ExpectedStudent,
    before: AttendanceStatus | null,
    after: AttendanceStatus | null,
  ): Promise<void> {
    await this.audit.record(tx, {
      action: 'centers.attendance.edit',
      entityType: 'group_session',
      entityId: session.id,
      before: { student: student.number, status: before },
      after: { student: student.number, status: after, group: group.name },
    });
  }

  private async rollOf(tx: Tx, member: ActingMember, found: SessionOfGroup): Promise<SessionRoll> {
    const { session, group } = found;
    const now = new Date();
    const expected = await this.repo.expected(tx, session);
    const records = await this.repo.records(tx, session.id);
    const byStudent = new Map(records.map((r) => [r.studentId, r]));
    const names = await this.names(tx, records);
    const accounts = await this.accounts.findMany(tx, [session.teacherUserId]);
    const rows = expected
      .map((s) => this.rowOf(s, byStudent.get(s.id), names))
      .sort((a, b) => a.name.localeCompare(b.name, 'ar') || a.number - b.number);
    const mayEdit = has(member, EDIT);
    return {
      id: session.id,
      group: { id: group.id, name: group.name, mode: group.mode },
      teacherName: accounts.get(session.teacherUserId)?.fullName ?? '',
      room: session.roomId
        ? { id: session.roomId, name: (await this.repo.roomName(tx, session.roomId)) ?? '' }
        : null,
      startsAt: session.startsAt.toISOString(),
      endsAt: session.endsAt.toISOString(),
      state: rollState(session, now),
      opensAt: rollOpensAt(session).toISOString(),
      online: !!session.liveStartedAt,
      canMark: (mayEdit || has(member, MARK)) && markWindow(session, now, mayEdit) === 'OK',
      closedAt: session.attendanceClosedAt?.toISOString() ?? null,
      rows,
      counts: countMarks(rows.map((r) => r.status)),
    };
  }

  private rowOf(
    s: ExpectedStudent,
    record: AttendanceRow | undefined,
    names: Map<string, string>,
  ): RollRow {
    return {
      studentId: s.id,
      number: s.number,
      name: s.fullName,
      noAccount: !s.userId,
      holds: s.holds,
      status: record?.status ?? null,
      method: record?.method ?? null,
      checkedInAt: record?.checkedInAt?.toISOString() ?? null,
      markedBy: record?.markedByUserId ? (names.get(record.markedByUserId) ?? '') : null,
    };
  }

  private async names(tx: Tx, records: AttendanceRow[]): Promise<Map<string, string>> {
    const ids = records.map((r) => r.markedByUserId).filter((id): id is string => !!id);
    const people = await this.accounts.findMany(tx, ids);
    return new Map([...people].map(([id, p]) => [id, p.fullName]));
  }
}

const has = (member: ActingMember, permission: string): boolean =>
  (member.permissions as readonly string[]).includes(permission);

const teaches = (member: ActingMember, { group, session }: SessionOfGroup): boolean =>
  member.userId === group.teacherUserId || member.userId === session.teacherUserId;

type DoorRow = Awaited<ReturnType<AttendanceRepository['doorSessions']>>[number];

const doorSession = (r: DoorRow): DoorSession => ({
  id: r.session.id,
  group: r.group,
  room: r.session.roomId ? { id: r.session.roomId, name: r.room ?? '' } : null,
  startsAt: r.session.startsAt.toISOString(),
  endsAt: r.session.endsAt.toISOString(),
  expected: r.expected,
  came: r.came,
});

const cardOf = (s: CenterStudentRow): StudentCard => ({
  studentId: s.id,
  number: s.studentNumber,
  code: s.cardCode,
  name: s.fullName,
});
