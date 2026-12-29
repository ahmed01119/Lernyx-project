import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type EnrollResult,
  type enrollSchema,
  type GroupWaitlist,
  type MyOffer,
  WEEK_ORDER,
} from '@edu/shared';
import { inArray } from 'drizzle-orm';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import type { StudyGroupRow, WaitlistRow } from '../infrastructure/centers.schema.js';
import { EnrollmentRepository } from '../infrastructure/enrollment.repository.js';
import { GroupRepository } from '../infrastructure/group.repository.js';
import { WaitlistRepository } from '../infrastructure/waitlist.repository.js';
import { center, seesAll } from './center-member.js';
import { EnrollmentService } from './enrollment.service.js';
import { WaitlistEngine } from './waitlist-engine.js';

type EnrollInput = z.output<typeof enrollSchema>;

const groupMissing = () => new AppError('GROUP_NOT_FOUND', HttpStatus.NOT_FOUND);
const entryMissing = () => new AppError('WAITLIST_ENTRY_NOT_FOUND', HttpStatus.NOT_FOUND);

/**
 * Waitlists of full groups (M5.5b, D104). When a place frees, the first one waiting is offered it
 * for 24 hours and the place is held meanwhile: a student with an account hears and answers from
 * their home; for one without, the desk hears and calls. An offer declined, run out or removed
 * passes to the next. The desk may give the place itself (the student came or called) or take
 * anyone off the list. Every change runs under the center's timetable lock, as places do.
 */
@Injectable()
export class WaitlistService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: WaitlistRepository,
    private readonly students: EnrollmentRepository,
    private readonly groups: GroupRepository,
    private readonly enrollment: EnrollmentService,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
    private readonly engine: WaitlistEngine,
  ) {}

  // ---- The desk ----

  /** The group's open entries; offers that ran out pass on first. */
  async list(groupId: string): Promise<GroupWaitlist> {
    const member = center();
    return this.database.transaction(async (tx) => {
      const group = await this.groups.find(tx, member.workspaceId, groupId);
      if (!group || (!seesAll(member) && group.teacherUserId !== member.userId)) {
        throw groupMissing();
      }
      await this.groups.lockTimetable(tx, member.workspaceId);
      if (!group.archivedAt) await this.engine.fill(tx, group);
      return this.entries(tx, groupId);
    });
  }

  /** Puts a student on a full group's list. A group with a free place takes them directly. */
  async add(groupId: string, input: EnrollInput): Promise<GroupWaitlist> {
    const member = center();
    return this.database.transaction(async (tx) => {
      await this.groups.lockTimetable(tx, member.workspaceId);
      const group = await this.enrollment.openGroup(tx, member.workspaceId, groupId);
      const student = await this.enrollment.resolveStudent(
        tx,
        member.workspaceId,
        member.userId,
        input.phone,
        input.fullName,
      );
      await this.addStudent(tx, member.userId, group, student.id);
      return this.entries(tx, groupId);
    });
  }

  /**
   * Puts a center student on an open group's list, under the timetable lock the caller holds:
   * never someone with a place or already waiting, and never while the group has a free place.
   */
  async addStudent(
    tx: Tx,
    actorUserId: string,
    group: StudyGroupRow,
    studentId: string,
  ): Promise<WaitlistRow> {
    if (await this.students.activeFor(tx, group.id, studentId)) {
      throw new AppError('ALREADY_ENROLLED', HttpStatus.CONFLICT);
    }
    if (await this.repo.openFor(tx, group.id, studentId)) {
      throw new AppError('ALREADY_WAITING', HttpStatus.CONFLICT);
    }
    await this.engine.fill(tx, group);
    if ((await this.engine.free(tx, group)) > 0) {
      throw new AppError('GROUP_HAS_PLACES', HttpStatus.CONFLICT);
    }
    const entry = await this.repo.insert(tx, {
      workspaceId: group.workspaceId,
      groupId: group.id,
      studentId,
      createdByUserId: actorUserId,
    });
    await this.record(tx, 'centers.waitlist.add', group, entry);
    return entry;
  }

  /** The desk gives the place: the offered student's held one, or a free place. */
  async enroll(entryId: string): Promise<EnrollResult> {
    const member = center();
    return this.database.transaction(async (tx) => {
      await this.groups.lockTimetable(tx, member.workspaceId);
      const entry = await this.openEntry(tx, entryId);
      const group = await this.enrollment.openGroup(tx, member.workspaceId, entry.groupId);
      // An offer that ran out passes on before anyone takes a place.
      await this.engine.fill(tx, group);
      const clashes = await this.enrollment.place(tx, member.userId, group, entry.studentId);
      return { ...(await this.enrollment.studentsOf(tx, group.id, group.capacity)), clashes };
    });
  }

  /** Takes a student off the list; a place they held passes to the next. */
  async remove(entryId: string): Promise<GroupWaitlist> {
    const member = center();
    return this.database.transaction(async (tx) => {
      await this.groups.lockTimetable(tx, member.workspaceId);
      const entry = await this.openEntry(tx, entryId);
      const group = await this.groups.find(tx, member.workspaceId, entry.groupId);
      if (!group) throw groupMissing();
      await this.repo.close(tx, entry.id, 'REMOVED');
      await this.record(tx, 'centers.waitlist.remove', group, entry);
      if (!group.archivedAt) await this.engine.fill(tx, group);
      return this.entries(tx, group.id);
    });
  }

  // ---- The student ----

  /** Places offered to the signed-in student that have not ended, soonest ending first. */
  async myOffers(): Promise<MyOffer[]> {
    return this.enrollment.asStudent(async (tx, records) => {
      if (!records.length) return [];
      const centers = await this.centers(
        tx,
        records.map((r) => r.workspaceId),
      );
      const found: MyOffer[] = [];
      for (const workspaceId of new Set(records.map((r) => r.workspaceId))) {
        const owner = centers.get(workspaceId);
        if (!owner) continue;
        await setWorkspaceScope(tx, workspaceId);
        const offers = await this.repo.offersOf(
          tx,
          records.filter((r) => r.workspaceId === workspaceId).map((r) => r.id),
          new Date(),
        );
        const slots = await this.students.slots(
          tx,
          offers.map((o) => o.groupId),
        );
        const teachers = await this.accounts.findMany(
          tx,
          offers.map((o) => o.teacherUserId),
        );
        for (const o of offers) {
          found.push({
            id: o.id,
            center: owner,
            group: { id: o.groupId, name: o.groupName, mode: o.mode },
            subject: { ar: o.subjectAr, en: o.subjectEn },
            grade: { ar: o.gradeAr, en: o.gradeEn },
            teacherName: teachers.get(o.teacherUserId)?.fullName ?? '',
            slots: slots
              .filter((s) => s.groupId === o.groupId)
              .map(({ weekday, startMinute, durationMinutes }) => ({
                weekday,
                startMinute,
                durationMinutes,
              }))
              .sort(
                (a, b) =>
                  WEEK_ORDER.indexOf(a.weekday as never) - WEEK_ORDER.indexOf(b.weekday as never) ||
                  a.startMinute - b.startMinute,
              ),
            expiresAt: o.expiresAt!.toISOString(),
          });
        }
      }
      return found.sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));
    });
  }

  /** The student takes the offered place, or declines it and it passes on. */
  async decide(offerId: string, accept: boolean): Promise<void> {
    await this.enrollment.asStudent(async (tx, records, userId) => {
      for (const workspaceId of new Set(records.map((r) => r.workspaceId))) {
        await setWorkspaceScope(tx, workspaceId);
        const entry = await this.repo.find(tx, offerId);
        if (!entry || !records.some((r) => r.id === entry.studentId)) continue;
        await this.groups.lockTimetable(tx, workspaceId);
        const fresh = (await this.repo.find(tx, offerId))!;
        if (
          fresh.status !== 'OFFERED' ||
          !fresh.offerExpiresAt ||
          fresh.offerExpiresAt <= new Date()
        ) {
          throw new AppError('OFFER_ENDED', HttpStatus.CONFLICT);
        }
        const group = await this.groups.find(tx, workspaceId, fresh.groupId);
        if (!group || group.archivedAt) throw new AppError('OFFER_ENDED', HttpStatus.CONFLICT);
        if (accept) {
          await this.enrollment.place(tx, userId, group, fresh.studentId);
        } else {
          await this.repo.close(tx, fresh.id, 'DECLINED');
          await this.record(tx, 'centers.waitlist.decline', group, fresh);
          await this.engine.fill(tx, group);
        }
        return;
      }
      throw entryMissing();
    });
  }

  // ---- Helpers ----

  private async openEntry(tx: Tx, id: string): Promise<WaitlistRow> {
    const entry = await this.repo.find(tx, id);
    if (!entry || (entry.status !== 'WAITING' && entry.status !== 'OFFERED')) throw entryMissing();
    return entry;
  }

  private async entries(tx: Tx, groupId: string): Promise<GroupWaitlist> {
    const rows = await this.repo.openEntries(tx, groupId);
    let position = 0;
    return {
      entries: rows.map((r) => ({
        id: r.id,
        studentId: r.studentId,
        fullName: r.fullName,
        phone: r.phone,
        hasAccount: !!r.userId,
        status: r.status as 'WAITING' | 'OFFERED',
        position: r.status === 'WAITING' ? ++position : null,
        offerExpiresAt: r.offerExpiresAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  private async centers(tx: Tx, ids: string[]) {
    const rows = await tx
      .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
      .from(workspaces)
      .where(inArray(workspaces.id, ids));
    return new Map(rows.map((r) => [r.id, { name: r.name, slug: r.slug }]));
  }

  private record(tx: Tx, action: string, group: StudyGroupRow, entry: WaitlistRow) {
    return this.audit.record(tx, {
      action,
      entityType: 'group',
      entityId: group.id,
      after: { entryId: entry.id, studentId: entry.studentId, group: group.name },
    });
  }
}
