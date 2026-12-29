import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type EnrollResult,
  type enrollSchema,
  type GroupStudents,
  type MyGroup,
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
import { EnrollmentRepository } from '../infrastructure/enrollment.repository.js';
import { GroupRepository } from '../infrastructure/group.repository.js';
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
      const group = await this.groups.find(tx, member.workspaceId, groupId);
      if (!group) throw groupMissing();
      if (group.archivedAt) throw new AppError('GROUP_ARCHIVED', HttpStatus.CONFLICT);

      let student = await this.repo.studentByPhone(tx, member.workspaceId, input.phone);
      if (!student) {
        const account = await this.accountFor(tx, input.phone);
        const fullName = account?.fullName ?? input.fullName;
        if (!fullName) throw invalid('fullName', 'REQUIRED');
        if (fullName.length < 2) throw invalid('fullName', 'TOO_SHORT');
        student = await this.repo.insertStudent(tx, {
          workspaceId: member.workspaceId,
          fullName,
          phone: input.phone,
          userId: account?.id ?? null,
          createdByUserId: member.userId,
        });
      } else if (!student.userId) {
        const account = await this.accountFor(tx, input.phone);
        if (account) await this.repo.linkStudent(tx, student.id, account.id);
      }

      if (await this.repo.activeFor(tx, groupId, student.id)) {
        throw new AppError('ALREADY_ENROLLED', HttpStatus.CONFLICT);
      }
      const taken = (await this.repo.activeCounts(tx, [groupId])).get(groupId) ?? 0;
      if (taken >= group.capacity) {
        throw new AppError('GROUP_FULL', HttpStatus.CONFLICT, {
          extensions: { capacity: group.capacity },
        });
      }
      if (!(await this.repo.hasActivePlace(tx, student.id))) {
        const plan = await this.subscriptions.planInForce(tx, member.workspaceId);
        const used = await this.repo.activeStudentCount(tx, member.workspaceId);
        if (used >= plan.limits.maxStudents) {
          throw new AppError('PLAN_LIMIT_REACHED', HttpStatus.FORBIDDEN, {
            extensions: { resource: 'students', used, limit: plan.limits.maxStudents },
          });
        }
      }

      const place = await this.repo.insertEnrollment(tx, {
        workspaceId: member.workspaceId,
        groupId,
        studentId: student.id,
        createdByUserId: member.userId,
      });
      await this.audit.record(tx, {
        action: 'centers.enrollment.add',
        entityType: 'group',
        entityId: groupId,
        after: { enrollmentId: place.id, studentId: student.id, group: group.name },
      });
      const clashes = await this.repo.clashes(tx, student.id, groupId);
      return {
        ...(await this.studentsOf(tx, groupId, group.capacity)),
        clashes: clashes.map((c) => ({ groupId: c.id, groupName: c.name })),
      };
    });
  }

  /**
   * The signed-in student's groups in every center. Records the desk made for their verified
   * phone before they had an account become theirs on the way. On an own platform, that center's
   * groups only.
   */
  async mine(): Promise<MyGroup[]> {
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
          const teachers = await this.accounts.findMany(
            tx,
            places.map((p) => p.teacherUserId),
          );
          for (const p of places) {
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
                .sort(
                  (a, b) => order(a.weekday) - order(b.weekday) || a.startMinute - b.startMinute,
                ),
              nextSessionAt: next.get(p.groupId)?.toISOString() ?? null,
              startedAt: p.startedAt.toISOString(),
            });
          }
        }
        return found.sort((a, b) => (a.nextSessionAt ?? '9').localeCompare(b.nextSessionAt ?? '9'));
      },
      { userId, userPhone: phone },
    );
  }

  private async studentsOf(tx: Tx, groupId: string, capacity: number): Promise<GroupStudents> {
    const rows = await this.repo.groupStudents(tx, groupId);
    return {
      capacity,
      students: rows.map((r) => ({
        enrollmentId: r.enrollmentId,
        studentId: r.studentId,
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
