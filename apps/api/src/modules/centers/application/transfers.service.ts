import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type EnrollResult,
  type GroupStudents,
  type TransferTarget,
  WEEK_ORDER,
  type withdrawSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { Notifier } from '../../notifications/application/notifier.js';
import type { StudyGroupRow } from '../infrastructure/centers.schema.js';
import { EnrollmentRepository } from '../infrastructure/enrollment.repository.js';
import { GroupRepository } from '../infrastructure/group.repository.js';
import { WaitlistRepository } from '../infrastructure/waitlist.repository.js';
import { center } from './center-member.js';
import { EnrollmentService } from './enrollment.service.js';
import { WaitlistEngine } from './waitlist-engine.js';

type WithdrawInput = z.output<typeof withdrawSchema>;
type Place = NonNullable<Awaited<ReturnType<EnrollmentRepository['activePlace']>>>;

const placeMissing = () => new AppError('ENROLLMENT_NOT_FOUND', HttpStatus.NOT_FOUND);
const groupMissing = () => new AppError('GROUP_NOT_FOUND', HttpStatus.NOT_FOUND);

/**
 * Ending a student's place in a group, or moving it to another group (M5.5c, D105). The place
 * stays as history with its reason. A move takes the new place first and then ends the old one, in
 * one transaction under the center's timetable lock, so the student is never in both or neither.
 * The freed place goes to the group's waitlist, and a student with an account is told either way.
 */
@Injectable()
export class TransfersService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: EnrollmentRepository,
    private readonly groups: GroupRepository,
    private readonly enrollment: EnrollmentService,
    private readonly waitlist: WaitlistRepository,
    private readonly engine: WaitlistEngine,
    private readonly accounts: AccountDirectory,
    private readonly notifier: Notifier,
    private readonly audit: AuditLogWriter,
  ) {}

  async withdraw(enrollmentId: string, input: WithdrawInput): Promise<GroupStudents> {
    const member = center();
    return this.database.transaction(async (tx) => {
      await this.groups.lockTimetable(tx, member.workspaceId);
      const { place, group } = await this.placeAndGroup(tx, member.workspaceId, enrollmentId);
      await this.repo.end(tx, place.id, {
        endReason: input.reason,
        endNote: input.note ?? null,
        endedByUserId: member.userId,
        transferredToGroupId: null,
      });
      await this.audit.record(tx, {
        action: 'centers.enrollment.withdraw',
        entityType: 'group',
        entityId: group.id,
        before: { enrollmentId: place.id, studentId: place.studentId, group: group.name },
        after: { reason: input.reason, ...(input.note ? { note: input.note } : {}) },
      });
      if (place.userId) {
        await this.notifier.notify(tx, [place.userId], group.workspaceId, {
          kind: 'GROUP_PLACE_ENDED',
          params: { group: group.name },
          link: '/learn',
          dedupeKey: `enrollment-end:${place.id}`,
        });
      }
      await this.engine.fill(tx, group);
      return this.enrollment.studentsOf(tx, group.id, group.capacity);
    });
  }

  /** Moves the student; returns the group they left, and clashes of the new group's times. */
  async transfer(enrollmentId: string, toGroupId: string): Promise<EnrollResult> {
    const member = center();
    return this.database.transaction(async (tx) => {
      await this.groups.lockTimetable(tx, member.workspaceId);
      const { place, group } = await this.placeAndGroup(tx, member.workspaceId, enrollmentId);
      if (toGroupId === group.id) {
        throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
          errors: [{ field: 'toGroupId', code: 'SAME_GROUP' }],
        });
      }
      const target = await this.enrollment.openGroup(tx, member.workspaceId, toGroupId);
      // The new place first: its checks (capacity, already there) refuse before anything changes.
      const clashes = await this.enrollment.place(tx, member.userId, target, place.studentId);
      await this.repo.end(tx, place.id, {
        endReason: 'TRANSFER',
        endNote: null,
        endedByUserId: member.userId,
        transferredToGroupId: target.id,
      });
      await this.audit.record(tx, {
        action: 'centers.enrollment.transfer',
        entityType: 'group',
        entityId: group.id,
        before: { enrollmentId: place.id, studentId: place.studentId, group: group.name },
        after: { toGroupId: target.id, group: target.name },
      });
      if (place.userId) {
        await this.notifier.notify(tx, [place.userId], group.workspaceId, {
          kind: 'GROUP_TRANSFERRED',
          params: { from: group.name, to: target.name },
          link: '/learn',
          dedupeKey: `enrollment-end:${place.id}`,
        });
      }
      await this.engine.fill(tx, group);
      const left = await this.enrollment.studentsOf(tx, group.id, group.capacity);
      return { ...left, clashes: clashes.filter((c) => c.groupId !== group.id) };
    });
  }

  /** The center's other open groups, same subject and grade first, with places left. */
  async targets(groupId: string): Promise<TransferTarget[]> {
    const member = center();
    return this.database.transaction(async (tx) => {
      const group = await this.groups.find(tx, member.workspaceId, groupId);
      if (!group) throw groupMissing();
      const rows = await this.repo.otherOpenGroups(tx, member.workspaceId, groupId);
      const ids = rows.map((r) => r.id);
      const now = new Date();
      const enrolled = await this.repo.activeCounts(tx, ids);
      const held = await this.waitlist.heldCounts(tx, ids, now);
      const slots = await this.repo.slots(tx, ids);
      const teachers = await this.accounts.findMany(
        tx,
        rows.map((r) => r.teacherUserId),
      );
      return rows
        .map((r) => ({
          id: r.id,
          name: r.name,
          subject: { ar: r.subjectAr, en: r.subjectEn },
          grade: { ar: r.gradeAr, en: r.gradeEn },
          teacherName: teachers.get(r.teacherUserId)?.fullName ?? '',
          sameTrack: r.subjectId === group.subjectId && r.gradeLevelId === group.gradeLevelId,
          free: Math.max(0, r.capacity - (enrolled.get(r.id) ?? 0) - (held.get(r.id) ?? 0)),
          slots: slots
            .filter((s) => s.groupId === r.id)
            .map(({ weekday, startMinute, durationMinutes }) => ({
              weekday,
              startMinute,
              durationMinutes,
            }))
            .sort((a, b) => order(a.weekday) - order(b.weekday) || a.startMinute - b.startMinute),
        }))
        .sort((a, b) => Number(b.sameTrack) - Number(a.sameTrack));
    });
  }

  private async placeAndGroup(
    tx: Tx,
    workspaceId: string,
    enrollmentId: string,
  ): Promise<{ place: Place; group: StudyGroupRow }> {
    const place = await this.repo.activePlace(tx, workspaceId, enrollmentId);
    if (!place) throw placeMissing();
    const group = await this.groups.find(tx, workspaceId, place.groupId);
    if (!group) throw placeMissing();
    return { place, group };
  }
}

/** Saturday first, as the center's week (D98). */
function order(weekday: number): number {
  return WEEK_ORDER.indexOf(weekday as never);
}
