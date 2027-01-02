import { Injectable } from '@nestjs/common';
import { and, asc, count, countDistinct, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { STUDENT_NUMBER_FROM } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import { newCardCode } from '../domain/student-card.js';
import { gradeLevels, subjects } from '../../taxonomy/infrastructure/taxonomy.schema.js';
import {
  branches,
  type CenterStudentRow,
  centerStudents,
  type GroupEnrollmentRow,
  groupEnrollments,
  groupSlots,
  studyGroups,
} from './centers.schema.js';

/**
 * A center's students and their places in groups (M5.5a). Runs in the caller's transaction: in the
 * center's scope, except `ownRecords` and `claim`, which run outside any workspace.
 */
@Injectable()
export class EnrollmentRepository {
  async studentByPhone(
    tx: Tx,
    workspaceId: string,
    phone: string,
  ): Promise<CenterStudentRow | undefined> {
    const [row] = await tx
      .select()
      .from(centerStudents)
      .where(and(eq(centerStudents.workspaceId, workspaceId), eq(centerStudents.phone, phone)));
    return row;
  }

  async insertStudent(
    tx: Tx,
    data: Pick<
      CenterStudentRow,
      'workspaceId' | 'fullName' | 'phone' | 'userId' | 'createdByUserId'
    >,
  ): Promise<CenterStudentRow> {
    // Numbers are handed out one at a time in a center, so two desks never take the same one.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${'student-number:' + data.workspaceId}, 0))`,
    );
    const [row] = await tx
      .insert(centerStudents)
      .values({
        ...data,
        studentNumber: sql`(select coalesce(max(${centerStudents.studentNumber}), ${STUDENT_NUMBER_FROM - 1}) + 1
          from ${centerStudents} where ${centerStudents.workspaceId} = ${data.workspaceId})`,
        cardCode: newCardCode(),
      })
      .returning();
    return row;
  }

  /** A new card: the old one's QR stops working. */
  async renewCard(tx: Tx, id: string): Promise<CenterStudentRow | undefined> {
    const [row] = await tx
      .update(centerStudents)
      .set({ cardCode: newCardCode() })
      .where(eq(centerStudents.id, id))
      .returning();
    return row;
  }

  async linkStudent(tx: Tx, id: string, userId: string): Promise<void> {
    await tx.update(centerStudents).set({ userId }).where(eq(centerStudents.id, id));
  }

  async activeFor(
    tx: Tx,
    groupId: string,
    studentId: string,
  ): Promise<GroupEnrollmentRow | undefined> {
    const [row] = await tx
      .select()
      .from(groupEnrollments)
      .where(
        and(
          eq(groupEnrollments.groupId, groupId),
          eq(groupEnrollments.studentId, studentId),
          eq(groupEnrollments.status, 'ACTIVE'),
        ),
      );
    return row;
  }

  /** Students with a place now, per group. */
  async activeCounts(tx: Tx, groupIds: string[]): Promise<Map<string, number>> {
    if (!groupIds.length) return new Map();
    const rows = await tx
      .select({ groupId: groupEnrollments.groupId, n: count() })
      .from(groupEnrollments)
      .where(
        and(inArray(groupEnrollments.groupId, groupIds), eq(groupEnrollments.status, 'ACTIVE')),
      )
      .groupBy(groupEnrollments.groupId);
    return new Map(rows.map((r) => [r.groupId, r.n]));
  }

  /** Students of the center with a place in any group now (the plan's student limit, D103). */
  async activeStudentCount(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ n: countDistinct(groupEnrollments.studentId) })
      .from(groupEnrollments)
      .where(
        and(eq(groupEnrollments.workspaceId, workspaceId), eq(groupEnrollments.status, 'ACTIVE')),
      );
    return row?.n ?? 0;
  }

  async hasActivePlace(tx: Tx, studentId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: groupEnrollments.id })
      .from(groupEnrollments)
      .where(and(eq(groupEnrollments.studentId, studentId), eq(groupEnrollments.status, 'ACTIVE')))
      .limit(1);
    return !!row;
  }

  async insertEnrollment(
    tx: Tx,
    data: Pick<GroupEnrollmentRow, 'workspaceId' | 'groupId' | 'studentId' | 'createdByUserId'>,
  ): Promise<GroupEnrollmentRow> {
    const [row] = await tx.insert(groupEnrollments).values(data).returning();
    return row;
  }

  /** The group's students now, in the order they joined. */
  async groupStudents(tx: Tx, groupId: string) {
    return tx
      .select({
        enrollmentId: groupEnrollments.id,
        studentId: centerStudents.id,
        number: centerStudents.studentNumber,
        fullName: centerStudents.fullName,
        phone: centerStudents.phone,
        userId: centerStudents.userId,
        startedAt: groupEnrollments.startedAt,
      })
      .from(groupEnrollments)
      .innerJoin(centerStudents, eq(centerStudents.id, groupEnrollments.studentId))
      .where(and(eq(groupEnrollments.groupId, groupId), eq(groupEnrollments.status, 'ACTIVE')))
      .orderBy(asc(groupEnrollments.startedAt), asc(groupEnrollments.id));
  }

  // ---- Transfers and withdrawals (M5.5c) ----

  /** An active place of the scoped center, with its student. */
  async activePlace(tx: Tx, workspaceId: string, enrollmentId: string) {
    const [row] = await tx
      .select({
        id: groupEnrollments.id,
        groupId: groupEnrollments.groupId,
        studentId: groupEnrollments.studentId,
        fullName: centerStudents.fullName,
        userId: centerStudents.userId,
      })
      .from(groupEnrollments)
      .innerJoin(centerStudents, eq(centerStudents.id, groupEnrollments.studentId))
      .where(
        and(
          eq(groupEnrollments.id, enrollmentId),
          eq(groupEnrollments.workspaceId, workspaceId),
          eq(groupEnrollments.status, 'ACTIVE'),
        ),
      );
    return row;
  }

  async end(
    tx: Tx,
    id: string,
    ending: Pick<
      GroupEnrollmentRow,
      'endReason' | 'endNote' | 'endedByUserId' | 'transferredToGroupId'
    >,
  ): Promise<void> {
    await tx
      .update(groupEnrollments)
      .set({ ...ending, status: 'ENDED', endedAt: new Date() })
      .where(and(eq(groupEnrollments.id, id), eq(groupEnrollments.status, 'ACTIVE')));
  }

  /** Students whose place in the group ended, newest first. */
  async formerStudents(tx: Tx, groupId: string, limit: number) {
    const moved = alias(studyGroups, 'moved_to');
    return tx
      .select({
        enrollmentId: groupEnrollments.id,
        studentId: centerStudents.id,
        fullName: centerStudents.fullName,
        phone: centerStudents.phone,
        startedAt: groupEnrollments.startedAt,
        endedAt: groupEnrollments.endedAt,
        reason: groupEnrollments.endReason,
        note: groupEnrollments.endNote,
        movedToId: moved.id,
        movedToName: moved.name,
      })
      .from(groupEnrollments)
      .innerJoin(centerStudents, eq(centerStudents.id, groupEnrollments.studentId))
      .leftJoin(moved, eq(moved.id, groupEnrollments.transferredToGroupId))
      .where(and(eq(groupEnrollments.groupId, groupId), eq(groupEnrollments.status, 'ENDED')))
      .orderBy(desc(groupEnrollments.endedAt), desc(groupEnrollments.id))
      .limit(limit);
  }

  /** The center's other open groups, with what the desk needs to choose one. */
  async otherOpenGroups(tx: Tx, workspaceId: string, groupId: string) {
    return tx
      .select({
        id: studyGroups.id,
        name: studyGroups.name,
        capacity: studyGroups.capacity,
        subjectId: studyGroups.subjectId,
        gradeLevelId: studyGroups.gradeLevelId,
        teacherUserId: studyGroups.teacherUserId,
        subjectAr: subjects.nameAr,
        subjectEn: subjects.nameEn,
        gradeAr: gradeLevels.nameAr,
        gradeEn: gradeLevels.nameEn,
      })
      .from(studyGroups)
      .innerJoin(subjects, eq(subjects.id, studyGroups.subjectId))
      .innerJoin(gradeLevels, eq(gradeLevels.id, studyGroups.gradeLevelId))
      .where(
        and(
          eq(studyGroups.workspaceId, workspaceId),
          isNull(studyGroups.archivedAt),
          ne(studyGroups.id, groupId),
        ),
      )
      .orderBy(asc(studyGroups.name));
  }

  /**
   * The student's other open groups that meet on the same weekday at an overlapping time as this
   * group: a warning for the desk, not a refusal.
   */
  async clashes(tx: Tx, studentId: string, groupId: string) {
    const rows = await tx.execute<{ id: string; name: string }>(sql`
      select distinct g.id, g.name
      from group_enrollments e
      join study_groups g on g.id = e.group_id and g.archived_at is null
      join group_slots theirs on theirs.group_id = g.id
      join group_slots ours on ours.group_id = ${groupId}
      where e.student_id = ${studentId} and e.status = 'ACTIVE' and g.id <> ${groupId}
        and theirs.weekday = ours.weekday
        and theirs.start_minute < ours.start_minute + ours.duration_minutes
        and ours.start_minute < theirs.start_minute + theirs.duration_minutes
      order by g.name`);
    return rows.rows;
  }

  // ---- The student's own side, across centers ----

  /** Records made for the student's verified phone before they had an account get it now. */
  async claim(tx: Tx, userId: string, phone: string): Promise<number> {
    const rows = await tx
      .update(centerStudents)
      .set({ userId })
      .where(and(isNull(centerStudents.userId), eq(centerStudents.phone, phone)))
      .returning({ id: centerStudents.id });
    return rows.length;
  }

  /** The student's records in every center (outside any workspace). */
  async ownRecords(tx: Tx, userId: string) {
    return tx
      .select({ id: centerStudents.id, workspaceId: centerStudents.workspaceId })
      .from(centerStudents)
      .where(eq(centerStudents.userId, userId));
  }

  /** The open groups a record has a place in, with what the student needs to get there. */
  async placesOf(tx: Tx, studentId: string) {
    return tx
      .select({
        enrollmentId: groupEnrollments.id,
        startedAt: groupEnrollments.startedAt,
        groupId: studyGroups.id,
        groupName: studyGroups.name,
        mode: studyGroups.mode,
        teacherUserId: studyGroups.teacherUserId,
        subjectAr: subjects.nameAr,
        subjectEn: subjects.nameEn,
        gradeAr: gradeLevels.nameAr,
        gradeEn: gradeLevels.nameEn,
        branchName: branches.name,
        area: branches.area,
        address: branches.address,
        branchPhone: branches.phone,
        mapUrl: branches.mapUrl,
      })
      .from(groupEnrollments)
      .innerJoin(studyGroups, eq(studyGroups.id, groupEnrollments.groupId))
      .innerJoin(branches, eq(branches.id, studyGroups.branchId))
      .innerJoin(subjects, eq(subjects.id, studyGroups.subjectId))
      .innerJoin(gradeLevels, eq(gradeLevels.id, studyGroups.gradeLevelId))
      .where(
        and(
          eq(groupEnrollments.studentId, studentId),
          eq(groupEnrollments.status, 'ACTIVE'),
          isNull(studyGroups.archivedAt),
        ),
      )
      .orderBy(asc(groupEnrollments.startedAt));
  }

  async slots(tx: Tx, groupIds: string[]) {
    if (!groupIds.length) return [];
    return tx
      .select({
        groupId: groupSlots.groupId,
        weekday: groupSlots.weekday,
        startMinute: groupSlots.startMinute,
        durationMinutes: groupSlots.durationMinutes,
      })
      .from(groupSlots)
      .where(inArray(groupSlots.groupId, groupIds));
  }
}
