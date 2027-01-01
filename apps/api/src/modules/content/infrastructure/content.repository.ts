import { Injectable } from '@nestjs/common';
import type { CourseStatus, LessonKind } from '@edu/shared';
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, max, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type CourseRow,
  courses,
  courseTeachers,
  courseUnits,
  type LessonRow,
  lessons,
  type LessonTextRow,
  lessonTexts,
  type UnitRow,
} from './content.schema.js';

/**
 * Data access for courses, units and lessons. All three tables are row-level secured: every
 * method expects the transaction to be scoped to the acting workspace.
 */
@Injectable()
export class ContentRepository {
  // ---- Courses ----

  /** Newest first; `cursor` is the id of the last course of the previous page. */
  async listCourses(
    tx: Tx,
    filter: { status?: CourseStatus; cursor?: string; limit: number; teacherUserId?: string },
  ): Promise<CourseRow[]> {
    return tx
      .select()
      .from(courses)
      .where(
        and(
          isNull(courses.deletedAt),
          // A center's teacher sees the courses linked to them only (M5.2).
          filter.teacherUserId
            ? inArray(
                courses.id,
                tx
                  .select({ id: courseTeachers.courseId })
                  .from(courseTeachers)
                  .where(eq(courseTeachers.teacherUserId, filter.teacherUserId)),
              )
            : undefined,
          filter.status ? eq(courses.status, filter.status) : undefined,
          filter.cursor ? lt(courses.id, filter.cursor) : undefined,
        ),
      )
      .orderBy(desc(courses.id))
      .limit(filter.limit);
  }

  async findCourse(tx: Tx, id: string): Promise<CourseRow | undefined> {
    const [row] = await tx
      .select()
      .from(courses)
      .where(and(eq(courses.id, id), isNull(courses.deletedAt)));
    return row;
  }

  /**
   * Locks a course for an edit of it or its outline, so concurrent edits (owner and assistant)
   * run one after the other: versions and positions stay consistent.
   */
  async lockCourse(tx: Tx, id: string): Promise<CourseRow | undefined> {
    const [row] = await tx
      .select()
      .from(courses)
      .where(and(eq(courses.id, id), isNull(courses.deletedAt)))
      .for('update');
    return row;
  }

  async insertCourse(
    tx: Tx,
    data: Pick<
      CourseRow,
      | 'workspaceId'
      | 'kind'
      | 'title'
      | 'description'
      | 'gradeLevelId'
      | 'subjectId'
      | 'createdByUserId'
    >,
  ): Promise<CourseRow> {
    const [row] = await tx.insert(courses).values(data).returning();
    return row;
  }

  async updateCourse(
    tx: Tx,
    id: string,
    data: Partial<
      Pick<
        CourseRow,
        | 'kind'
        | 'title'
        | 'description'
        | 'gradeLevelId'
        | 'subjectId'
        | 'status'
        | 'publishAt'
        | 'fixedOrder'
        | 'version'
      >
    >,
  ): Promise<CourseRow> {
    const [row] = await tx.update(courses).set(data).where(eq(courses.id, id)).returning();
    return row;
  }

  /** Marks the course as changed (its `updated_at`) after an outline edit. */
  async touchCourse(tx: Tx, id: string): Promise<void> {
    await tx
      .update(courses)
      .set({ updatedAt: sql`now()` })
      .where(eq(courses.id, id));
  }

  async softDeleteCourse(tx: Tx, id: string): Promise<void> {
    await tx
      .update(courses)
      .set({ deletedAt: sql`now()` })
      .where(eq(courses.id, id));
  }

  /** Unit, lesson and exam counts per course. */
  async outlineCounts(tx: Tx, courseIds: string[]): Promise<Map<string, OutlineCounts>> {
    const result = new Map<string, OutlineCounts>();
    if (courseIds.length === 0) return result;
    for (const id of courseIds) result.set(id, { ...NO_ITEMS });
    const units = await tx
      .select({ courseId: courseUnits.courseId, n: count() })
      .from(courseUnits)
      .where(inArray(courseUnits.courseId, courseIds))
      .groupBy(courseUnits.courseId);
    const lessonRows = await tx
      .select({ courseId: lessons.courseId, kind: lessons.kind, n: count() })
      .from(lessons)
      .where(inArray(lessons.courseId, courseIds))
      .groupBy(lessons.courseId, lessons.kind);
    for (const u of units) result.get(u.courseId)!.units = u.n;
    for (const l of lessonRows) {
      result.get(l.courseId)![COUNT_OF[l.kind]] = l.n;
    }
    return result;
  }

  // ---- Teachers of a center's courses (M5.2, R3) ----

  async courseTeacherIds(tx: Tx, courseIds: string[]): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>();
    if (courseIds.length === 0) return result;
    const rows = await tx
      .select()
      .from(courseTeachers)
      .where(inArray(courseTeachers.courseId, courseIds))
      .orderBy(asc(courseTeachers.createdAt));
    for (const r of rows)
      result.set(r.courseId, [...(result.get(r.courseId) ?? []), r.teacherUserId]);
    return result;
  }

  async isCourseTeacher(tx: Tx, courseId: string, teacherUserId: string): Promise<boolean> {
    const [row] = await tx
      .select({ courseId: courseTeachers.courseId })
      .from(courseTeachers)
      .where(
        and(eq(courseTeachers.courseId, courseId), eq(courseTeachers.teacherUserId, teacherUserId)),
      );
    return !!row;
  }

  async replaceCourseTeachers(
    tx: Tx,
    workspaceId: string,
    courseId: string,
    teacherUserIds: string[],
  ): Promise<void> {
    await tx.delete(courseTeachers).where(eq(courseTeachers.courseId, courseId));
    if (teacherUserIds.length === 0) return;
    await tx
      .insert(courseTeachers)
      .values(teacherUserIds.map((teacherUserId) => ({ workspaceId, courseId, teacherUserId })));
  }

  /** The courses (not removed) each teacher is linked to, for the center's teachers page. */
  async coursesOfTeachers(
    tx: Tx,
    teacherUserIds: string[],
  ): Promise<Map<string, { id: string; title: string; status: string }[]>> {
    const result = new Map<string, { id: string; title: string; status: string }[]>();
    if (teacherUserIds.length === 0) return result;
    const rows = await tx
      .select({
        teacherUserId: courseTeachers.teacherUserId,
        id: courses.id,
        title: courses.title,
        status: courses.status,
      })
      .from(courseTeachers)
      .innerJoin(courses, eq(courses.id, courseTeachers.courseId))
      .where(and(inArray(courseTeachers.teacherUserId, teacherUserIds), isNull(courses.deletedAt)))
      .orderBy(desc(courses.id));
    for (const { teacherUserId, ...course } of rows) {
      result.set(teacherUserId, [...(result.get(teacherUserId) ?? []), course]);
    }
    return result;
  }

  async coursesById(
    tx: Tx,
    ids: string[],
  ): Promise<Map<string, { id: string; title: string; status: string }>> {
    if (ids.length === 0) return new Map();
    const rows = await tx
      .select({ id: courses.id, title: courses.title, status: courses.status })
      .from(courses)
      .where(and(inArray(courses.id, [...new Set(ids)]), isNull(courses.deletedAt)));
    return new Map(rows.map((r) => [r.id, r]));
  }

  async recentCourses(
    tx: Tx,
    limit: number,
  ): Promise<{ id: string; title: string; status: string }[]> {
    return tx
      .select({ id: courses.id, title: courses.title, status: courses.status })
      .from(courses)
      .where(isNull(courses.deletedAt))
      .orderBy(desc(courses.id))
      .limit(limit);
  }

  // ---- Units ----

  async listUnits(tx: Tx, courseId: string): Promise<UnitRow[]> {
    return tx
      .select()
      .from(courseUnits)
      .where(eq(courseUnits.courseId, courseId))
      .orderBy(asc(courseUnits.position), asc(courseUnits.id));
  }

  async findUnit(tx: Tx, id: string): Promise<UnitRow | undefined> {
    const [row] = await tx.select().from(courseUnits).where(eq(courseUnits.id, id));
    return row;
  }

  async lastUnitPosition(tx: Tx, courseId: string): Promise<number | null> {
    const [row] = await tx
      .select({ position: max(courseUnits.position) })
      .from(courseUnits)
      .where(eq(courseUnits.courseId, courseId));
    return row?.position ?? null;
  }

  async insertUnit(
    tx: Tx,
    data: Pick<UnitRow, 'workspaceId' | 'courseId' | 'title' | 'position'>,
  ): Promise<UnitRow> {
    const [row] = await tx.insert(courseUnits).values(data).returning();
    return row;
  }

  async renameUnit(tx: Tx, id: string, title: string): Promise<UnitRow> {
    const [row] = await tx
      .update(courseUnits)
      .set({ title })
      .where(eq(courseUnits.id, id))
      .returning();
    return row;
  }

  async deleteUnit(tx: Tx, id: string): Promise<void> {
    await tx.delete(courseUnits).where(eq(courseUnits.id, id));
  }

  /** Positions follow the order of `unitIds`, in one statement. */
  async orderUnits(tx: Tx, unitIds: string[]): Promise<void> {
    if (unitIds.length === 0) return;
    await tx.execute(sql`
      update ${courseUnits} set position = v.position
      from unnest(${pgArray(unitIds)}::uuid[]) with ordinality as v(id, position)
      where ${courseUnits.id} = v.id`);
  }

  // ---- Lessons ----

  /** The course's outline items in order; only one kind when `kind` is given. */
  async listLessons(tx: Tx, courseId: string, kind?: LessonKind): Promise<LessonRow[]> {
    return tx
      .select()
      .from(lessons)
      .where(and(eq(lessons.courseId, courseId), kind ? eq(lessons.kind, kind) : undefined))
      .orderBy(asc(lessons.position), asc(lessons.id));
  }

  /** An outline item; only of that kind when `kind` is given. */
  async findLesson(tx: Tx, id: string, kind?: LessonKind): Promise<LessonRow | undefined> {
    const [row] = await tx
      .select()
      .from(lessons)
      .where(and(eq(lessons.id, id), kind ? eq(lessons.kind, kind) : undefined));
    return row;
  }

  async lessonText(tx: Tx, lessonId: string): Promise<LessonTextRow | undefined> {
    const [row] = await tx.select().from(lessonTexts).where(eq(lessonTexts.lessonId, lessonId));
    return row;
  }

  /** An empty text takes the row away. */
  async saveLessonText(
    tx: Tx,
    row: Pick<LessonTextRow, 'lessonId' | 'workspaceId' | 'body' | 'updatedByUserId'>,
  ): Promise<void> {
    if (!row.body) {
      await tx.delete(lessonTexts).where(eq(lessonTexts.lessonId, row.lessonId));
      return;
    }
    const { body, updatedByUserId } = row;
    await tx
      .insert(lessonTexts)
      .values(row)
      .onConflictDoUpdate({ target: lessonTexts.lessonId, set: { body, updatedByUserId } });
  }

  async countLessons(tx: Tx, courseId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(lessons)
      .where(eq(lessons.courseId, courseId));
    return row?.n ?? 0;
  }

  async countUnits(tx: Tx, courseId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(courseUnits)
      .where(eq(courseUnits.courseId, courseId));
    return row?.n ?? 0;
  }

  async lastLessonPosition(tx: Tx, unitId: string): Promise<number | null> {
    const [row] = await tx
      .select({ position: max(lessons.position) })
      .from(lessons)
      .where(eq(lessons.unitId, unitId));
    return row?.position ?? null;
  }

  async insertLesson(
    tx: Tx,
    data: Pick<LessonRow, 'workspaceId' | 'courseId' | 'unitId' | 'kind' | 'title' | 'position'>,
  ): Promise<LessonRow> {
    const [row] = await tx.insert(lessons).values(data).returning();
    return row;
  }

  /** Makes room for an item right after `position` in a unit. */
  async makeRoomAfter(tx: Tx, unitId: string, position: number): Promise<void> {
    await tx
      .update(lessons)
      .set({ position: sql`${lessons.position} + 1` })
      .where(and(eq(lessons.unitId, unitId), gt(lessons.position, position)));
  }

  async updateLesson(
    tx: Tx,
    id: string,
    data: Partial<
      Pick<
        LessonRow,
        'title' | 'description' | 'visibility' | 'releaseAt' | 'isFreePreview' | 'version'
      >
    >,
  ): Promise<LessonRow> {
    const [row] = await tx.update(lessons).set(data).where(eq(lessons.id, id)).returning();
    return row;
  }

  async deleteLesson(tx: Tx, id: string): Promise<void> {
    await tx.delete(lessons).where(eq(lessons.id, id));
  }

  /** Puts each lesson in its unit at its index there, in one statement. */
  async placeLessons(tx: Tx, units: { id: string; lessonIds: string[] }[]): Promise<void> {
    const ids: string[] = [];
    const unitIds: string[] = [];
    const positions: number[] = [];
    for (const unit of units) {
      unit.lessonIds.forEach((lessonId, index) => {
        ids.push(lessonId);
        unitIds.push(unit.id);
        positions.push(index);
      });
    }
    if (ids.length === 0) return;
    await tx.execute(sql`
      update ${lessons} set unit_id = v.unit_id, position = v.position
      from unnest(${pgArray(ids)}::uuid[], ${pgArray(unitIds)}::uuid[], ${pgArray(positions)}::int[])
        as v(id, unit_id, position)
      where ${lessons.id} = v.id`);
  }
}

export interface OutlineCounts {
  units: number;
  lessons: number;
  exams: number;
  assignments: number;
  live: number;
}

const NO_ITEMS: OutlineCounts = { units: 0, lessons: 0, exams: 0, assignments: 0, live: 0 };

const COUNT_OF: Record<LessonKind, Exclude<keyof OutlineCounts, 'units'>> = {
  LESSON: 'lessons',
  EXAM: 'exams',
  ASSIGNMENT: 'assignments',
  LIVE: 'live',
};

/**
 * A PostgreSQL array literal sent as one parameter (Drizzle would spread a JS array into a list).
 * Only for validated uuids and integers.
 */
function pgArray(values: (string | number)[]): string {
  return `{${values.join(',')}}`;
}
