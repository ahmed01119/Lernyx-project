import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AttendanceRate,
  MY_RECENT_MARKS,
  type EnrollResult,
  type enrollSchema,
  FORMER_STUDENTS_SHOWN,
  type GroupStudents,
  type MyGroup,
  type StudentClash,
  type StudentLookup,
  WEEK_ORDER,
} from '@edu/shared';
import { inArray } from 'drizzle-orm';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { shownOnPlatform } from '../../../common/request-context/request-context.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import {
  AccountDirectory,
  type AccountInfo,
} from '../../identity/application/account-directory.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import { AttendanceRepository } from '../infrastructure/attendance.repository.js';
import { EnrollmentRepository } from '../infrastructure/enrollment.repository.js';
import { GroupClassRepository } from '../infrastructure/group-class.repository.js';
import { GroupRepository } from '../infrastructure/group.repository.js';
import { WaitlistRepository } from '../infrastructure/waitlist.repository.js';
import type { CenterStudentRow, StudyGroupRow } from '../infrastructure/centers.schema.js';
import { CenterPaymentsService, seesPayments } from './center-payments.service.js';
import { center, seesAll } from './center-member.js';

type EnrollInput = z.output<typeof enrollSchema>;

const groupMissing = () => new AppError('GROUP_NOT_FOUND', HttpStatus.NOT_FOUND);
const invalid = (field: string, code: string) =>
  new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, { errors: [{ field, code }] });

/**
 * A center's students and their places in groups (M5.5a, D103). The desk registers a student by
 * phone: the center's record for that phone, else the platform account with that verified phone,
 * else a new record under the typed name. A group never takes more students than its capacity, and
 * a center never more students than its plan allows (students with a place in any group).
 */
@Injectable()
export class EnrollmentService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: EnrollmentRepository,
    private readonly groups: GroupRepository,
    private readonly accounts: AccountDirectory,
    private readonly subscriptions: SubscriptionsService,
    private readonly audit: AuditLogWriter,
    private readonly waitlist: WaitlistRepository,
    private readonly classes: GroupClassRepository,
    private readonly attendance: AttendanceRepository,
    private readonly payments: CenterPaymentsService,
  ) {}

  /** What is known about a phone, so the desk sees the name before registering. */
  async lookup(phone: string): Promise<StudentLookup> {
    const member = center();
    return this.database.transaction(async (tx) => {
      const record = await this.repo.studentByPhone(tx, member.workspaceId, phone);
      if (record)
        return { found: 'RECORD', fullName: record.fullName, hasAccount: !!record.userId };
      const account = await this.accountFor(tx, phone);
      return account
        ? { found: 'ACCOUNT', fullName: account.fullName, hasAccount: true }
        : { found: null, fullName: null, hasAccount: false };
    });
  }

  async students(groupId: string): Promise<GroupStudents> {
    const member = center();
    return this.database.transaction(async (tx) => {
      const group = await this.groups.find(tx, member.workspaceId, groupId);
      if (!group || (!seesAll(member) && group.teacherUserId !== member.userId)) {
        throw groupMissing();
      }
      return this.studentsOf(tx, groupId, group.capacity);
    });
  }

  async enroll(groupId: string, input: EnrollInput): Promise<EnrollResult> {
    const member = center();
    return this.database.transaction(async (tx) => {
      // The timetable lock also guards capacity changes, so no place slips past a smaller one.
      await this.groups.lockTimetable(tx, member.workspaceId);
      const group = await this.openGroup(tx, member.workspaceId, groupId);
      const student = await this.resolveStudent(
        tx,
        member.workspaceId,
        member.userId,
        input.phone,
        input.fullName,
      );
      const clashes = await this.place(tx, member.userId, group, student.id);
      return { ...(await this.studentsOf(tx, groupId, group.capacity)), clashes };
    });
  }

  /** An open group of the scoped center. */
  async openGroup(tx: Tx, workspaceId: string, groupId: string): Promise<StudyGroupRow> {
    const group = await this.groups.find(tx, workspaceId, groupId);
    if (!group) throw groupMissing();
    if (group.archivedAt) throw new AppError('GROUP_ARCHIVED', HttpStatus.CONFLICT);
    return group;
  }

  /**
   * The center's record for a phone: the one it has (linked to the account with that confirmed
   * phone when there is one now), else a new one under the account's name or the typed name.
   */
  async resolveStudent(
    tx: Tx,
    workspaceId: string,
    actorUserId: string,
    phone: string,
    typedName: string | undefined,
  ): Promise<CenterStudentRow> {
    const student = await this.repo.studentByPhone(tx, workspaceId, phone);
    if (student) {
      if (!student.userId) {
        const account = await this.accountFor(tx, phone);
        if (account) await this.repo.linkStudent(tx, student.id, account.id);
      }
      return student;
    }
    const account = await this.accountFor(tx, phone);
    const fullName = account?.fullName ?? typedName;
    if (!fullName) throw invalid('fullName', 'REQUIRED');
    if (fullName.length < 2) throw invalid('fullName', 'TOO_SHORT');
    return this.repo.insertStudent(tx, {
      workspaceId,
      fullName,
      phone,
      userId: account?.id ?? null,
      createdByUserId: actorUserId,
    });
  }

  /**
   * Gives the student a place in the group, under the center's timetable lock: never twice, never
   * past the capacity (places held by offers count, except the student's own offer), never past
   * the plan's student limit. An open waitlist entry of the student for this group ends with it.
   * Returns the student's other groups at an overlapping time.
   */
  async place(
    tx: Tx,
    actorUserId: string,
    group: StudyGroupRow,
    studentId: string,
  ): Promise<StudentClash[]> {
    if (await this.repo.activeFor(tx, group.id, studentId)) {
      throw new AppError('ALREADY_ENROLLED', HttpStatus.CONFLICT);
    }
    const now = new Date();
    const waiting = await this.waitlist.openFor(tx, group.id, studentId);
    const ownOffer =
      waiting?.status === 'OFFERED' && waiting.offerExpiresAt && waiting.offerExpiresAt > now;
    const enrolled = (await this.repo.activeCounts(tx, [group.id])).get(group.id) ?? 0;
    const held = (await this.waitlist.heldCounts(tx, [group.id], now)).get(group.id) ?? 0;
    if (enrolled + held - (ownOffer ? 1 : 0) >= group.capacity) {
      throw new AppError('GROUP_FULL', HttpStatus.CONFLICT, {
        extensions: { capacity: group.capacity },
      });
    }
    if (!(await this.repo.hasActivePlace(tx, studentId))) {
      const plan = await this.subscriptions.planInForce(tx, group.workspaceId);
      const used = await this.repo.activeStudentCount(tx, group.workspaceId);
      if (used >= plan.limits.maxStudents) {
        throw new AppError('PLAN_LIMIT_REACHED', HttpStatus.FORBIDDEN, {
          extensions: { resource: 'students', used, limit: plan.limits.maxStudents },
        });
      }
    }
    const placed = await this.repo.insertEnrollment(tx, {
      workspaceId: group.workspaceId,
      groupId: group.id,
      studentId,
      createdByUserId: actorUserId,
    });
    if (waiting) await this.waitlist.close(tx, waiting.id, 'ENROLLED');
    await this.audit.record(tx, {
      action: 'centers.enrollment.add',
      entityType: 'group',
      entityId: group.id,
      after: {
        enrollmentId: placed.id,
        studentId,
        group: group.name,
        ...(waiting ? { fromWaitlist: waiting.id } : {}),
      },
    });
    const clashes = await this.repo.clashes(tx, studentId, group.id);
    return clashes.map((c) => ({ groupId: c.id, groupName: c.name }));
  }

  /**
   * The signed-in student's groups in every center. Records the desk made for their verified
   * phone before they had an account become theirs on the way. On an own platform, that center's
   * groups only.
   */
  async mine(): Promise<MyGroup[]> {
    return this.asStudent(async (tx, records) => {
      if (!records.length) return [];
      const centers = await tx
        .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
        .from(workspaces)
        .where(
          inArray(
            workspaces.id,
            records.map((r) => r.workspaceId),
          ),
        );
      const found: MyGroup[] = [];
      for (const record of records) {
        const owner = centers.find((c) => c.id === record.workspaceId);
        if (!owner) continue;
        // Groups and their times belong to the center: read in its scope.
        await setWorkspaceScope(tx, record.workspaceId);
        const places = await this.repo.placesOf(tx, record.id);
        const ids = places.map((p) => p.groupId);
        const slots = await this.repo.slots(tx, ids);
        const next = await this.groups.nextSessions(tx, ids);
        const live = await this.classes.liveGroups(tx, ids);
        const changes = await this.groups.studentChanges(tx, ids);
        const teachers = await this.accounts.findMany(
          tx,
          places.map((p) => p.teacherUserId),
        );
        for (const p of places) {
          const rate = (await this.attendance.studentRates(tx, p.groupId)).get(record.id);
          const marks = await this.attendance.studentMarks(
            tx,
            p.groupId,
            record.id,
            MY_RECENT_MARKS,
          );
          found.push({
            enrollmentId: p.enrollmentId,
            center: { name: owner.name, slug: owner.slug },
            group: { id: p.groupId, name: p.groupName, mode: p.mode },
            subject: { ar: p.subjectAr, en: p.subjectEn },
            grade: { ar: p.gradeAr, en: p.gradeEn },
            teacherName: teachers.get(p.teacherUserId)?.fullName ?? '',
            branch: {
              name: p.branchName,
              area: p.area,
              address: p.address,
              phone: p.branchPhone,
              mapUrl: p.mapUrl,
            },
            slots: slots
              .filter((s) => s.groupId === p.groupId)
              .map(({ weekday, startMinute, durationMinutes }) => ({
                weekday,
                startMinute,
                durationMinutes,
              }))
              .sort((a, b) => order(a.weekday) - order(b.weekday) || a.startMinute - b.startMinute),
            nextSessionAt: next.get(p.groupId)?.toISOString() ?? null,
            liveNow: live.has(p.groupId),
            startedAt: p.startedAt.toISOString(),
            attendance: marks.length
              ? {
                  rate: rate ?? { came: 0, counted: 0 },
                  recent: marks.map((m) => ({
                    startsAt: m.startsAt.toISOString(),
                    status: m.status,
                  })),
                }
              : null,
            cancelled: changes.cancelled.get(p.groupId) ?? [],
            nextKind: changes.next.get(p.groupId) ?? null,
          });
        }
      }
      return found.sort((a, b) => (a.nextSessionAt ?? '9').localeCompare(b.nextSessionAt ?? '9'));
    });
  }

  /**
   * Runs `fn` for the signed-in student, outside any workspace, with their records in every
   * center (on an own platform, that center's only). Records the desk made for their confirmed
   * phone before they had an account become theirs first.
   */
  async asStudent<T>(
    fn: (tx: Tx, records: { id: string; workspaceId: string }[], userId: string) => Promise<T>,
  ): Promise<T> {
    const userId = currentUserId();
    const account = await this.database.transaction((tx) => this.accounts.find(tx, userId), {
      userId,
    });
    const phone = account?.phone && account.phoneVerified ? account.phone : undefined;
    return this.database.transaction(
      async (tx) => {
        if (phone) await this.repo.claim(tx, userId, phone);
        const records = (await this.repo.ownRecords(tx, userId)).filter((r) =>
          shownOnPlatform(r.workspaceId),
        );
        return fn(tx, records, userId);
      },
      { userId, userPhone: phone },
    );
  }

  async studentsOf(tx: Tx, groupId: string, capacity: number): Promise<GroupStudents> {
    const rows = await this.repo.groupStudents(tx, groupId);
    const held = await this.waitlist.heldCounts(tx, [groupId], new Date());
    const former = await this.repo.formerStudents(tx, groupId, FORMER_STUDENTS_SHOWN);
    const rates = await this.attendance.studentRates(tx, groupId);
    // What each still owes in this group (M5.8), for members who see payments.
    const member = center();
    const owed = seesPayments(member)
      ? await this.payments.owedInGroup(
          tx,
          member,
          groupId,
          rows.map((r) => r.studentId),
        )
      : null;
    return {
      capacity,
      held: held.get(groupId) ?? 0,
      former: former.map((f) => ({
        enrollmentId: f.enrollmentId,
        studentId: f.studentId,
        fullName: f.fullName,
        phone: f.phone,
        startedAt: f.startedAt.toISOString(),
        endedAt: (f.endedAt ?? f.startedAt).toISOString(),
        reason: f.reason ?? 'OTHER',
        note: f.note,
        movedTo: f.movedToId ? { id: f.movedToId, name: f.movedToName ?? '' } : null,
      })),
      students: rows.map((r) => ({
        attendance: orNull(rates.get(r.studentId)),
        owedPiasters: owed ? (owed.get(r.studentId) ?? 0) : null,
        enrollmentId: r.enrollmentId,
        studentId: r.studentId,
        number: r.number,
        fullName: r.fullName,
        phone: r.phone,
        hasAccount: !!r.userId,
        startedAt: r.startedAt.toISOString(),
      })),
    };
  }

  /** A student account whose phone was confirmed: only then is it surely this student's. */
  private async accountFor(tx: Tx, phone: string): Promise<AccountInfo | undefined> {
    const account = await this.accounts.findStudent(tx, { kind: 'phone', value: phone });
    return account?.phoneVerified ? account : undefined;
  }
}

/** Saturday first, as the center's week (D98). */
function order(weekday: number): number {
  return WEEK_ORDER.indexOf(weekday as never);
}

/** A rate only once a session counted. */
const orNull = (r: AttendanceRate | undefined): AttendanceRate | null =>
  r && r.counted > 0 ? r : null;
