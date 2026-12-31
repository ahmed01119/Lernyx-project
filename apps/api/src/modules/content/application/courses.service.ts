import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  COURSE_LIMITS,
  courseState,
  LIVE_LIMITS,
  MAX_SCHEDULE_DAYS,
  type courseVersionSchema,
  type lessonReleaseSchema,
  type publishCourseSchema,
  type CourseDetail,
  type CourseList,
  type courseListQuerySchema,
  type CourseSummary,
  type AssignmentOutlineInfo,
  type ExamOutlineInfo,
  type createCourseSchema,
  type createLessonSchema,
  type LessonOutline,
  type LessonText,
  type saveLessonTextSchema,
  type LiveOutlineInfo,
  type MediaSummary,
  type outlineOrderSchema,
  type UnitOutline,
  type updateCourseSchema,
  type updateLessonSchema,
  type courseTeachersSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AiLedger } from '../../ai/application/ai-ledger.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { TaxonomyRepository } from '../../taxonomy/infrastructure/taxonomy.repository.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { WorkspaceTeam } from '../../workspaces/application/workspace-team.js';
import { isSameOutline, nextPosition } from '../domain/outline.js';
import { ContentRepository, type OutlineCounts } from '../infrastructure/content.repository.js';
import { EXAM_ITEMS, type ExamItems } from './exam-items.port.js';
import { MediaService } from './media.service.js';
import type { CourseRow, LessonRow, UnitRow } from '../infrastructure/content.schema.js';

type ListQuery = z.output<typeof courseListQuerySchema>;
type CreateCourse = z.output<typeof createCourseSchema>;
type UpdateCourse = z.output<typeof updateCourseSchema>;
type CreateLesson = z.output<typeof createLessonSchema>;
type UpdateLesson = z.output<typeof updateLessonSchema>;
type SaveLessonText = z.output<typeof saveLessonTextSchema>;
type OutlineOrder = z.output<typeof outlineOrderSchema>;
type PublishCourse = z.output<typeof publishCourseSchema>;
type CourseVersion = z.output<typeof courseVersionSchema>;
type LessonRelease = z.output<typeof lessonReleaseSchema>;
type CourseTeachers = z.output<typeof courseTeachersSchema>;
type Teachers = Map<string, { userId: string; fullName: string }[]>;

/**
 * Courses and their outline in the acting workspace (M1.1). Permissions are checked by the
 * controller; this service keeps the outline consistent: edits of one course run one at a time
 * (row lock), edits carry the version the client read, and a course has bounded size.
 */
@Injectable()
export class CoursesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ContentRepository,
    private readonly taxonomy: TaxonomyRepository,
    private readonly audit: AuditLogWriter,
    private readonly media: MediaService,
    private readonly holdings: AccessLookup,
    @Inject(EXAM_ITEMS) private readonly exams: ExamItems,
    private readonly team: WorkspaceTeam,
    private readonly accounts: AccountDirectory,
    private readonly ledger: AiLedger,
  ) {}

  // ---- Courses ----

  async list(query: ListQuery): Promise<CourseList> {
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      const rows = await this.repo.listCourses(tx, {
        ...query,
        limit: query.limit + 1,
        teacherUserId: actor.isTeacher ? actor.userId : undefined,
      });
      const page = rows.slice(0, query.limit);
      const counts = await this.repo.outlineCounts(
        tx,
        page.map((c) => c.id),
      );
      const teachers = await this.teachersOf(
        tx,
        page.map((c) => c.id),
      );
      return {
        items: page.map((c) => toSummary(c, counts.get(c.id)!, teachers.get(c.id))),
        nextCursor: rows.length > query.limit ? page[page.length - 1].id : null,
      };
    });
  }

  async create(input: CreateCourse): Promise<CourseDetail> {
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      await this.checkGradeAndSubject(tx, input.gradeLevelId, input.subjectId);
      const course = await this.repo.insertCourse(tx, {
        workspaceId: actor.workspaceId,
        kind: input.kind,
        title: input.title,
        description: emptyToNull(input.description),
        gradeLevelId: input.gradeLevelId,
        subjectId: input.subjectId,
        createdByUserId: actor.userId,
      });
      // A center's teacher teaches the course they make (M5.2).
      if (actor.isTeacher) {
        await this.repo.replaceCourseTeachers(tx, actor.workspaceId, course.id, [actor.userId]);
      }
      await this.audit.record(tx, {
        action: 'content.course.create',
        entityType: 'course',
        entityId: course.id,
        after: { title: course.title, kind: course.kind },
      });
      return this.detail(tx, course);
    });
  }

  async get(id: string): Promise<CourseDetail> {
    return this.database.transaction(async (tx) => {
      const course = await this.repo.findCourse(tx, id);
      if (!course || !(await this.mayWorkOn(tx, course.id))) throw notFound('COURSE_NOT_FOUND');
      return this.detail(tx, course);
    });
  }

  /**
   * The teachers of a center's course (M5.2, R3): active teachers of the center only. Set by
   * the center's staff, not by its teachers, so a teacher cannot hand a course to themselves.
   */
  async setTeachers(id: string, input: CourseTeachers): Promise<CourseDetail> {
    const actor = actingMember();
    if (actor.workspaceType !== 'CENTER') throw new AppError('CENTER_ONLY', HttpStatus.FORBIDDEN);
    if (actor.isTeacher) throw new AppError('PERMISSION_DENIED', HttpStatus.FORBIDDEN);
    return this.database.transaction(async (tx) => {
      const course = await this.lockedCourse(tx, id);
      const active = await this.team.activeTeacherUserIds(tx);
      const before = (await this.repo.courseTeacherIds(tx, [course.id])).get(course.id) ?? [];
      // A suspended teacher already linked may stay; nobody else who is not teaching here.
      if (input.teacherUserIds.some((u) => !active.has(u) && !before.includes(u))) {
        throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
          errors: [{ field: 'teacherUserIds', code: 'INVALID' }],
        });
      }
      await this.repo.replaceCourseTeachers(tx, actor.workspaceId, course.id, input.teacherUserIds);
      await this.audit.record(tx, {
        action: 'content.course.teachers',
        entityType: 'course',
        entityId: course.id,
        before: { teacherUserIds: before },
        after: { teacherUserIds: input.teacherUserIds },
      });
      return this.detail(tx, course);
    });
  }

  async update(id: string, input: UpdateCourse): Promise<CourseDetail> {
    return this.database.transaction(async (tx) => {
      const course = await this.lockedCourse(tx, id);
      checkVersion(course.version, input.version);
      const gradeLevelId = input.gradeLevelId ?? course.gradeLevelId;
      const subjectId = input.subjectId ?? course.subjectId;
      if (gradeLevelId !== course.gradeLevelId || subjectId !== course.subjectId) {
        await this.checkGradeAndSubject(tx, gradeLevelId, subjectId);
      }
      const updated = await this.repo.updateCourse(tx, id, {
        title: input.title,
        kind: input.kind,
        description: input.description === undefined ? undefined : emptyToNull(input.description),
        gradeLevelId,
        subjectId,
        fixedOrder: input.fixedOrder,
        version: course.version + 1,
      });
      return this.detail(tx, updated);
    });
  }

  async remove(id: string): Promise<void> {
    const refs = await this.database.transaction(async (tx) => {
      const course = await this.lockedCourse(tx, id);
      await this.refuseIfHeld(tx, id);
      await this.refuseIfCodesOpen(tx, id);
      const lessonIds = (await this.repo.listLessons(tx, id)).map((l) => l.id);
      const released = await this.releaseFiles(tx, lessonIds);
      await this.repo.softDeleteCourse(tx, id);
      await this.audit.record(tx, {
        action: 'content.course.delete',
        entityType: 'course',
        entityId: id,
        before: { title: course.title, status: course.status, files: released.length },
      });
      return released;
    });
    await this.media.removeBytes(refs);
  }

  // ---- Publishing (M1.3) ----

  /**
   * Publishes a draft now or at a set time, re-schedules a course that is not live yet, or brings
   * an archived course back. A live course is not re-scheduled: that would hide it again.
   */
  async publish(id: string, input: PublishCourse): Promise<CourseDetail> {
    return this.database.transaction(async (tx) => {
      const course = await this.lockedCourse(tx, id);
      checkVersion(course.version, input.version);
      const now = new Date();
      const state = courseState(course, now);
      if (state === 'PUBLISHED') throw statusConflict(state);
      if ((await this.repo.countLessons(tx, id)) === 0) {
        throw new AppError('COURSE_EMPTY', HttpStatus.CONFLICT);
      }
      const publishAt = scheduleTime(input.publishAt, now, 'publishAt');
      const updated = await this.repo.updateCourse(tx, id, {
        status: 'PUBLISHED',
        publishAt,
        version: course.version + 1,
      });
      await this.audit.record(tx, {
        action: 'content.course.publish',
        entityType: 'course',
        entityId: id,
        before: { status: course.status, publishAt: course.publishAt?.toISOString() ?? null },
        after: { status: 'PUBLISHED', publishAt: publishAt.toISOString() },
      });
      return this.detail(tx, updated);
    });
  }

  /**
   * Back to draft: students no longer see it. A course someone holds is archived instead (M2.1b),
   * so its buyers keep it.
   */
  async unpublish(id: string, input: CourseVersion): Promise<CourseDetail> {
    return this.database.transaction(async (tx) => {
      const course = await this.lockedCourse(tx, id);
      checkVersion(course.version, input.version);
      if (course.status !== 'PUBLISHED') throw statusConflict(courseState(course));
      await this.refuseIfHeld(tx, id);
      const updated = await this.repo.updateCourse(tx, id, {
        status: 'DRAFT',
        publishAt: null,
        version: course.version + 1,
      });
      await this.audit.record(tx, {
        action: 'content.course.unpublish',
        entityType: 'course',
        entityId: id,
        before: { status: course.status, publishAt: course.publishAt?.toISOString() ?? null },
        after: { status: 'DRAFT' },
      });
      return this.detail(tx, updated);
    });
  }

  /** Closes a live course to new buyers; those who have it keep it. */
  async archive(id: string, input: CourseVersion): Promise<CourseDetail> {
    return this.database.transaction(async (tx) => {
      const course = await this.lockedCourse(tx, id);
      checkVersion(course.version, input.version);
      const state = courseState(course);
      if (state !== 'PUBLISHED') throw statusConflict(state);
      const updated = await this.repo.updateCourse(tx, id, {
        status: 'ARCHIVED',
        version: course.version + 1,
      });
      await this.audit.record(tx, {
        action: 'content.course.archive',
        entityType: 'course',
        entityId: id,
        before: { status: course.status },
        after: { status: 'ARCHIVED' },
      });
      return this.detail(tx, updated);
    });
  }

  /** When a lesson shows to students, and whether it is a free preview. */
  async releaseLesson(lessonId: string, input: LessonRelease): Promise<LessonOutline> {
    return this.database.transaction(async (tx) => {
      const { course, lesson } = await this.lockedLesson(tx, lessonId);
      checkVersion(lesson.version, input.version);
      const releaseAt =
        input.visibility === 'SCHEDULED'
          ? scheduleTime(input.releaseAt, new Date(), 'releaseAt', true)
          : null;
      const updated = await this.repo.updateLesson(tx, lessonId, {
        visibility: input.visibility,
        releaseAt,
        isFreePreview: input.isFreePreview,
        version: lesson.version + 1,
      });
      await this.repo.touchCourse(tx, course.id);
      await this.audit.record(tx, {
        action: 'content.lesson.release',
        entityType: 'lesson',
        entityId: lessonId,
        before: {
          visibility: lesson.visibility,
          releaseAt: lesson.releaseAt?.toISOString() ?? null,
          isFreePreview: lesson.isFreePreview,
        },
        after: {
          visibility: updated.visibility,
          releaseAt: updated.releaseAt?.toISOString() ?? null,
          isFreePreview: updated.isFreePreview,
        },
      });
      return this.outlineItem(tx, updated);
    });
  }

  // ---- Units ----

  async addUnit(courseId: string, title: string): Promise<CourseDetail> {
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      const course = await this.lockedCourse(tx, courseId);
      if ((await this.repo.countUnits(tx, courseId)) >= COURSE_LIMITS.units) {
        throw limitReached('units', COURSE_LIMITS.units);
      }
      const last = await this.repo.lastUnitPosition(tx, courseId);
      await this.repo.insertUnit(tx, {
        workspaceId: actor.workspaceId,
        courseId,
        title,
        position: nextPosition(last === null ? [] : [last]),
      });
      await this.repo.touchCourse(tx, courseId);
      return this.detail(tx, course);
    });
  }

  async renameUnit(unitId: string, title: string): Promise<CourseDetail> {
    return this.database.transaction(async (tx) => {
      const { course } = await this.lockedUnit(tx, unitId);
      await this.repo.renameUnit(tx, unitId, title);
      await this.repo.touchCourse(tx, course.id);
      return this.detail(tx, course);
    });
  }

  /** Deletes the unit with its lessons (the web app asks for confirmation first). */
  async removeUnit(unitId: string): Promise<CourseDetail> {
    const { detail, refs } = await this.database.transaction(async (tx) => {
      const { course, unit } = await this.lockedUnit(tx, unitId);
      const lessonIds = (await this.repo.listLessons(tx, course.id))
        .filter((l) => l.unitId === unitId)
        .map((l) => l.id);
      const released = await this.releaseFiles(tx, lessonIds);
      const images = await this.exams.release(tx, lessonIds);
      await this.repo.deleteUnit(tx, unitId);
      await this.repo.touchCourse(tx, course.id);
      await this.audit.record(tx, {
        action: 'content.unit.delete',
        entityType: 'course_unit',
        entityId: unitId,
        before: { courseId: course.id, title: unit.title, files: released.length },
      });
      return { detail: await this.detail(tx, course), refs: { files: released, images } };
    });
    await this.media.removeBytes(refs.files);
    await this.exams.removeImages(refs.images);
    return detail;
  }

  // ---- Lessons ----

  async addLesson(courseId: string, input: CreateLesson): Promise<CourseDetail> {
    const actor = actingMember();
    if (input.kind === 'LIVE' && !this.exams.liveReady) {
      throw new AppError('LIVE_NOT_READY', HttpStatus.CONFLICT);
    }
    return this.database.transaction(async (tx) => {
      const course = await this.lockedCourse(tx, courseId);
      const unit = await this.repo.findUnit(tx, input.unitId);
      if (!unit || unit.courseId !== courseId) throw notFound('UNIT_NOT_FOUND');
      if ((await this.repo.countLessons(tx, courseId)) >= COURSE_LIMITS.lessons) {
        throw limitReached('lessons', COURSE_LIMITS.lessons);
      }
      const last = await this.repo.lastLessonPosition(tx, unit.id);
      const item = await this.repo.insertLesson(tx, {
        workspaceId: actor.workspaceId,
        courseId,
        unitId: unit.id,
        kind: input.kind,
        title: input.title,
        position: nextPosition(last === null ? [] : [last]),
      });
      if (item.kind !== 'LESSON') {
        await this.exams.create(tx, {
          lessonId: item.id,
          workspaceId: actor.workspaceId,
          kind: item.kind,
        });
      }
      await this.repo.touchCourse(tx, courseId);
      return this.detail(tx, course);
    });
  }

  async updateLesson(lessonId: string, input: UpdateLesson): Promise<LessonOutline> {
    return this.database.transaction(async (tx) => {
      const { course, lesson } = await this.lockedLesson(tx, lessonId);
      checkVersion(lesson.version, input.version);
      const updated = await this.repo.updateLesson(tx, lessonId, {
        title: input.title,
        description: input.description === undefined ? undefined : emptyToNull(input.description),
        version: lesson.version + 1,
      });
      await this.repo.touchCourse(tx, course.id);
      return this.outlineItem(tx, updated);
    });
  }

  /** What the student's assistant explains the lesson from (M10.4a, D122). */
  async lessonText(lessonId: string): Promise<LessonText> {
    return this.database.transaction(async (tx) => {
      const lesson = await this.repo.findLesson(tx, lessonId, 'LESSON');
      const course = lesson && (await this.repo.findCourse(tx, lesson.courseId));
      if (!course || !(await this.mayWorkOn(tx, course.id))) throw notFound('LESSON_NOT_FOUND');
      const { workspaceId } = actingMember();
      const row = await this.repo.lessonText(tx, lessonId);
      const by = row && (await this.accounts.find(tx, row.updatedByUserId));
      return {
        available: this.ledger.assistantOpen,
        enabled:
          this.ledger.assistantOpen && (await this.ledger.isOn(tx, workspaceId, 'ASSISTANT')),
        body: row?.body ?? '',
        updatedAt: row?.updatedAt.toISOString() ?? null,
        by: by?.fullName ?? null,
      };
    });
  }

  /** May be written before the owner turns the assistant on. An empty text removes it. */
  async saveLessonText(lessonId: string, input: SaveLessonText): Promise<LessonOutline> {
    const { userId, workspaceId } = actingMember();
    // Removing what was written stays possible once the assistant is closed.
    if (input.body && !this.ledger.assistantOpen) {
      throw new AppError('AI_UNAVAILABLE', HttpStatus.CONFLICT);
    }
    return this.database.transaction(async (tx) => {
      const { course, lesson } = await this.lockedLesson(tx, lessonId);
      if (lesson.kind !== 'LESSON') throw notFound('LESSON_NOT_FOUND');
      checkVersion(lesson.version, input.version);
      await this.repo.saveLessonText(tx, {
        lessonId,
        workspaceId,
        body: input.body,
        updatedByUserId: userId,
      });
      const updated = await this.repo.updateLesson(tx, lessonId, { version: lesson.version + 1 });
      await this.repo.touchCourse(tx, course.id);
      await this.audit.record(tx, {
        action: 'content.lesson.ai_text',
        entityType: 'lesson',
        entityId: lessonId,
        after: { letters: input.body.length },
      });
      return this.outlineItem(tx, updated);
    });
  }

  async removeLesson(lessonId: string): Promise<CourseDetail> {
    const { detail, refs } = await this.database.transaction(async (tx) => {
      const { course, lesson } = await this.lockedLesson(tx, lessonId);
      const released = await this.releaseFiles(tx, [lessonId]);
      const images = await this.exams.release(tx, [lessonId]);
      await this.repo.deleteLesson(tx, lessonId);
      await this.repo.touchCourse(tx, course.id);
      await this.audit.record(tx, {
        action: DELETE_ACTIONS[lesson.kind],
        entityType: 'lesson',
        entityId: lessonId,
        before: { courseId: course.id, title: lesson.title, files: released.length },
      });
      return { detail: await this.detail(tx, course), refs: { files: released, images } };
    });
    await this.media.removeBytes(refs.files);
    await this.exams.removeImages(refs.images);
    return detail;
  }

  /** Applies a whole new order; refused when the client's outline is out of date. */
  async reorder(courseId: string, order: OutlineOrder): Promise<CourseDetail> {
    return this.database.transaction(async (tx) => {
      const course = await this.lockedCourse(tx, courseId);
      const units = await this.repo.listUnits(tx, courseId);
      const lessonRows = await this.repo.listLessons(tx, courseId);
      const current = units.map((u) => ({
        id: u.id,
        lessonIds: lessonRows.filter((l) => l.unitId === u.id).map((l) => l.id),
      }));
      if (!isSameOutline(current, order.units)) {
        throw new AppError('OUTLINE_CHANGED', HttpStatus.CONFLICT);
      }
      await this.repo.orderUnits(
        tx,
        order.units.map((u) => u.id),
      );
      await this.repo.placeLessons(tx, order.units);
      await this.repo.touchCourse(tx, courseId);
      return this.detail(tx, course);
    });
  }

  // ---- Helpers ----

  private async detail(tx: Tx, course: CourseRow): Promise<CourseDetail> {
    // Read again: an outline edit has just moved `updated_at`.
    const fresh = (await this.repo.findCourse(tx, course.id)) ?? course;
    const units = await this.repo.listUnits(tx, course.id);
    const lessonRows = await this.repo.listLessons(tx, course.id);
    const ids = lessonRows.map((l) => l.id);
    const media = await this.media.forLessons(tx, ids);
    const exams = await this.exams.summaries(tx, ids);
    const assignments = await this.exams.assignmentSummaries(tx, ids);
    const live = await this.exams.liveSummaries(tx, ids);
    const teachers = await this.teachersOf(tx, [course.id]);
    return {
      ...toDetail(
        fresh,
        units,
        lessonRows,
        media,
        { exams, assignments, live },
        teachers.get(course.id),
      ),
      liveReady: this.exams.liveReady,
    };
  }

  /** Names of the teachers linked to each course (M5.2); none outside centers. */
  private async teachersOf(tx: Tx, courseIds: string[]): Promise<Teachers> {
    const ids = await this.repo.courseTeacherIds(tx, courseIds);
    const accounts = await this.accounts.findMany(tx, [...new Set([...ids.values()].flat())]);
    const result: Teachers = new Map();
    for (const [courseId, userIds] of ids) {
      result.set(
        courseId,
        userIds.map((userId) => ({ userId, fullName: accounts.get(userId)?.fullName ?? '' })),
      );
    }
    return result;
  }

  /** A center's teacher works only on the courses linked to them (M5.2, D97). */
  private async mayWorkOn(tx: Tx, courseId: string): Promise<boolean> {
    const actor = actingMember();
    return !actor.isTeacher || this.repo.isCourseTeacher(tx, courseId, actor.userId);
  }

  /** One outline item as the editor shows it. */
  private async outlineItem(tx: Tx, lesson: LessonRow): Promise<LessonOutline> {
    const media = await this.media.forLessons(tx, [lesson.id]);
    const exams = await this.exams.summaries(tx, [lesson.id]);
    const assignments = await this.exams.assignmentSummaries(tx, [lesson.id]);
    const live = await this.exams.liveSummaries(tx, [lesson.id]);
    return toLesson(lesson, media.get(lesson.id) ?? [], {
      exam: exams.get(lesson.id),
      assignment: assignments.get(lesson.id),
      live: live.get(lesson.id),
    });
  }

  /**
   * Releases the files of items about to be deleted: lesson media and the files students handed
   * in for assignments (M3.5a). Returns the keys for `removeBytes` after the commit.
   */
  private async releaseFiles(tx: Tx, lessonIds: string[]): Promise<string[]> {
    return [
      ...(await this.media.releaseForLessons(tx, lessonIds)),
      ...(await this.media.releaseAssets(tx, await this.exams.handInFiles(tx, lessonIds))),
    ];
  }

  /** A course with codes still usable is not deleted: cards for it may be out there (M2.2). */
  private async refuseIfCodesOpen(tx: Tx, courseId: string): Promise<void> {
    if (await this.holdings.hasOpenCodes(tx, { kind: 'COURSE', id: courseId })) {
      throw new AppError('COURSE_HAS_CODES', HttpStatus.CONFLICT);
    }
    if (await this.holdings.hasPendingReceipts(tx, { kind: 'COURSE', id: courseId })) {
      throw new AppError('COURSE_HAS_RECEIPTS', HttpStatus.CONFLICT);
    }
  }

  /** A course anyone was given (and not revoked) keeps its buyers: no draft, no delete. */
  private async refuseIfHeld(tx: Tx, courseId: string): Promise<void> {
    if (await this.holdings.hasHolders(tx, { kind: 'COURSE', id: courseId })) {
      throw new AppError('COURSE_HAS_BUYERS', HttpStatus.CONFLICT);
    }
  }

  private async lockedCourse(tx: Tx, id: string): Promise<CourseRow> {
    const course = await this.repo.lockCourse(tx, id);
    if (!course || !(await this.mayWorkOn(tx, course.id))) throw notFound('COURSE_NOT_FOUND');
    return course;
  }

  private async lockedUnit(tx: Tx, unitId: string): Promise<{ course: CourseRow; unit: UnitRow }> {
    const unit = await this.repo.findUnit(tx, unitId);
    const course = unit && (await this.repo.lockCourse(tx, unit.courseId));
    if (!unit || !course || !(await this.mayWorkOn(tx, course.id)))
      throw notFound('UNIT_NOT_FOUND');
    return { course, unit };
  }

  private async lockedLesson(
    tx: Tx,
    lessonId: string,
  ): Promise<{ course: CourseRow; lesson: LessonRow }> {
    const found = await this.repo.findLesson(tx, lessonId);
    const course = found && (await this.repo.lockCourse(tx, found.courseId));
    // Read again under the lock: the version may have moved while waiting for it.
    const lesson = course && (await this.repo.findLesson(tx, lessonId));
    if (!lesson || !course || !(await this.mayWorkOn(tx, course.id))) {
      throw notFound('LESSON_NOT_FOUND');
    }
    return { course, lesson };
  }

  private async checkGradeAndSubject(tx: Tx, gradeLevelId: string, subjectId: string) {
    const errors: { field: string; code: string }[] = [];
    if (!(await this.taxonomy.isActiveGrade(tx, gradeLevelId))) {
      errors.push({ field: 'gradeLevelId', code: 'INVALID' });
    }
    if (
      !(await this.taxonomy.isActiveSubject(tx, subjectId)) ||
      !(await this.taxonomy.gradeStudies(tx, gradeLevelId, subjectId))
    ) {
      errors.push({ field: 'subjectId', code: 'INVALID' });
    }
    if (errors.length) throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, { errors });
  }
}

function checkVersion(current: number, given: number): void {
  if (current !== given) {
    throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
      extensions: { currentVersion: current },
    });
  }
}

/**
 * The time something goes live. Absent or past means now (a course); a lesson keeps a past time
 * as given (it simply shows already). Never more than MAX_SCHEDULE_DAYS ahead.
 */
function scheduleTime(given: string | undefined, now: Date, field: string, keepPast = false): Date {
  const at = given ? new Date(given) : now;
  if (at.getTime() > now.getTime() + MAX_SCHEDULE_DAYS * 86_400_000) {
    throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
      errors: [{ field, code: 'TOO_LATE' }],
    });
  }
  return at < now && !keepPast ? now : at;
}

function statusConflict(currentState: string): AppError {
  return new AppError('COURSE_STATUS_CONFLICT', HttpStatus.CONFLICT, {
    extensions: { currentState },
  });
}

function notFound(code: 'COURSE_NOT_FOUND' | 'UNIT_NOT_FOUND' | 'LESSON_NOT_FOUND'): AppError {
  return new AppError(code, HttpStatus.NOT_FOUND);
}

function limitReached(item: 'units' | 'lessons', limit: number): AppError {
  return new AppError('COURSE_LIMIT_REACHED', HttpStatus.CONFLICT, {
    extensions: { item, limit },
  });
}

function emptyToNull(text: string | undefined): string | null {
  return text ? text : null;
}

function toSummary(
  c: CourseRow,
  counts: OutlineCounts,
  teachers: CourseSummary['teachers'] = [],
): CourseSummary {
  return {
    id: c.id,
    title: c.title,
    kind: c.kind,
    status: c.status,
    publishAt: c.publishAt?.toISOString() ?? null,
    gradeLevelId: c.gradeLevelId,
    subjectId: c.subjectId,
    unitCount: counts.units,
    lessonCount: counts.lessons,
    examCount: counts.exams,
    assignmentCount: counts.assignments,
    liveCount: counts.live,
    fixedOrder: c.fixedOrder,
    teachers,
    version: c.version,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

const DELETE_ACTIONS: Record<LessonRow['kind'], string> = {
  LESSON: 'content.lesson.delete',
  EXAM: 'content.exam.delete',
  ASSIGNMENT: 'content.assignment.delete',
  LIVE: 'content.live.delete',
};

/** What an item's own kind adds to it. */
interface ItemInfo {
  exam?: ExamOutlineInfo | null;
  assignment?: AssignmentOutlineInfo;
  live?: LiveOutlineInfo;
}

export function toLesson(
  l: LessonRow,
  media: MediaSummary[],
  { exam, assignment, live }: ItemInfo,
): LessonOutline {
  return {
    id: l.id,
    unitId: l.unitId,
    kind: l.kind,
    title: l.title,
    description: l.description,
    visibility: l.visibility,
    releaseAt: l.releaseAt?.toISOString() ?? null,
    isFreePreview: l.isFreePreview,
    version: l.version,
    media,
    exam:
      l.kind === 'EXAM'
        ? (exam ?? { questionCount: 0, totalPoints: 0, durationMinutes: null, afterMediaId: null })
        : null,
    assignment:
      l.kind === 'ASSIGNMENT'
        ? (assignment ?? {
            type: 'UPLOAD',
            dueAt: null,
            maxScore: 10,
            questionCount: 0,
            waiting: 0,
          })
        : null,
    live:
      l.kind === 'LIVE'
        ? (live ?? {
            startsAt: null,
            durationMinutes: LIVE_LIMITS.defaultMinutes,
            state: 'NOT_SET',
          })
        : null,
  };
}

function toDetail(
  c: CourseRow,
  units: UnitRow[],
  lessonRows: LessonRow[],
  media: Map<string, MediaSummary[]>,
  info: {
    exams: Map<string, ExamOutlineInfo>;
    assignments: Map<string, AssignmentOutlineInfo>;
    live: Map<string, LiveOutlineInfo>;
  },
  teachers: CourseSummary['teachers'] = [],
): Omit<CourseDetail, 'liveReady'> {
  const outline: UnitOutline[] = units.map((u) => ({
    id: u.id,
    title: u.title,
    lessons: lessonRows
      .filter((l) => l.unitId === u.id)
      .map((l) =>
        toLesson(l, media.get(l.id) ?? [], {
          exam: info.exams.get(l.id),
          assignment: info.assignments.get(l.id),
          live: info.live.get(l.id),
        }),
      ),
  }));
  const of = (kind: LessonRow['kind']) => lessonRows.filter((l) => l.kind === kind).length;
  return {
    ...toSummary(
      c,
      {
        units: units.length,
        lessons: of('LESSON'),
        exams: of('EXAM'),
        assignments: of('ASSIGNMENT'),
        live: of('LIVE'),
      },
      teachers,
    ),
    description: c.description,
    units: outline,
  };
}
