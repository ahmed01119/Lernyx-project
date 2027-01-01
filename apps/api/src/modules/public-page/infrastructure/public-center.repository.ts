import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { branches, groupSlots, studyGroups } from '../../centers/infrastructure/centers.schema.js';
import { courseTeachers } from '../../content/infrastructure/content.schema.js';
import {
  academicYears,
  gradeLevels,
  subjects,
} from '../../taxonomy/infrastructure/taxonomy.schema.js';
import { workspaceMembers } from '../../workspaces/infrastructure/workspaces.schema.js';

/**
 * What a center's public page reads besides its courses and books (M5.4a), like the rest of the
 * public read model: in a transaction scoped to the center, so row-level security keeps it there.
 */
@Injectable()
export class PublicCenterRepository {
  async openBranches(tx: Tx) {
    return tx
      .select({
        id: branches.id,
        name: branches.name,
        governorate: branches.governorate,
        area: branches.area,
        address: branches.address,
        phone: branches.phone,
        mapUrl: branches.mapUrl,
      })
      .from(branches)
      .where(isNull(branches.archivedAt))
      .orderBy(asc(branches.createdAt), asc(branches.id));
  }

  /** Active teachers the center did not hide: the places it set first, then by when they joined. */
  async shownTeachers(tx: Tx) {
    return tx
      .select({
        id: workspaceMembers.id,
        userId: workspaceMembers.userId,
        subjectIds: workspaceMembers.teacherSubjectIds,
        gradeLevelIds: workspaceMembers.teacherGradeLevelIds,
      })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.isTeacher, true),
          eq(workspaceMembers.status, 'ACTIVE'),
          eq(workspaceMembers.publicHidden, false),
        ),
      )
      .orderBy(
        sql`${workspaceMembers.publicPosition} asc nulls last`,
        asc(workspaceMembers.createdAt),
        asc(workspaceMembers.id),
      );
  }

  /** Listed groups of the current academic year that are not archived, with their names. */
  async listedGroups(tx: Tx) {
    return tx
      .select({
        id: studyGroups.id,
        name: studyGroups.name,
        teacherUserId: studyGroups.teacherUserId,
        branchId: studyGroups.branchId,
        mode: studyGroups.mode,
        paymentType: studyGroups.paymentType,
        pricePiasters: studyGroups.pricePiasters,
        courseId: studyGroups.courseId,
        gradeAr: gradeLevels.nameAr,
        gradeEn: gradeLevels.nameEn,
        subjectAr: subjects.nameAr,
        subjectEn: subjects.nameEn,
      })
      .from(studyGroups)
      .innerJoin(academicYears, eq(academicYears.id, studyGroups.academicYearId))
      .innerJoin(gradeLevels, eq(gradeLevels.id, studyGroups.gradeLevelId))
      .innerJoin(subjects, eq(subjects.id, studyGroups.subjectId))
      .where(
        and(
          eq(studyGroups.listed, true),
          isNull(studyGroups.archivedAt),
          eq(academicYears.isCurrent, true),
        ),
      )
      .orderBy(asc(studyGroups.name), asc(studyGroups.id));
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

  /** Subject and grade names by id, for the teachers' cards. */
  async names(tx: Tx, subjectIds: string[], gradeIds: string[]) {
    const s = subjectIds.length
      ? await tx
          .select({ id: subjects.id, ar: subjects.nameAr, en: subjects.nameEn })
          .from(subjects)
          .where(inArray(subjects.id, subjectIds))
      : [];
    const g = gradeIds.length
      ? await tx
          .select({ id: gradeLevels.id, ar: gradeLevels.nameAr, en: gradeLevels.nameEn })
          .from(gradeLevels)
          .where(inArray(gradeLevels.id, gradeIds))
          .orderBy(asc(gradeLevels.sortOrder))
      : [];
    return { subjects: s, grades: g };
  }

  /** Which teachers each of these courses is linked to. */
  async courseTeachers(tx: Tx, courseIds: string[]) {
    if (!courseIds.length) return [];
    return tx
      .select({ courseId: courseTeachers.courseId, teacherUserId: courseTeachers.teacherUserId })
      .from(courseTeachers)
      .where(inArray(courseTeachers.courseId, courseIds));
  }
}
