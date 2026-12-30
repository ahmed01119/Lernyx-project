import { Injectable } from '@nestjs/common';
import type {
  AssignmentOutlineInfo,
  ExamOutlineInfo,
  ExamVideoChoice,
  LessonKind,
  LessonOutline,
  LiveOutlineInfo,
  OrderStep,
} from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import { ContentRepository } from '../infrastructure/content.repository.js';
import { LearningRepository, type WatchWorkspace } from '../infrastructure/learning.repository.js';
import { MediaRepository } from '../infrastructure/media.repository.js';
import { lessonBefore } from '../domain/video-exams.js';
import type { CourseRow, LessonRow } from '../infrastructure/content.schema.js';
import { actingTeacherId } from './teacher-scope.js';
import { CourseOrder } from './course-order.service.js';
import { toLesson } from './courses.service.js';

export interface ItemTitle {
  title: string;
  kind: 'EXAM' | 'ASSIGNMENT';
  courseId: string;
  courseTitle: string;
}

export interface ExamItem {
  course: CourseRow;
  unitTitle: string;
  item: LessonRow;
}

/**
 * The outline items the assessment module works on (M3.1, M3.5): the place, title and release
 * rules of an exam or an assignment stay in the course outline. Every method runs in the caller's transaction.
 */
@Injectable()
export class OutlineItems {
  constructor(
    private readonly repo: ContentRepository,
    private readonly learning: LearningRepository,
    private readonly order: CourseOrder,
    private readonly media: MediaRepository,
  ) {}

  /**
   * The videos an exam may follow (M3.4b): the ready videos of the nearest lesson before it in its
   * unit, with only exams between. Null when there is no such lesson.
   */
  async videoChoices(
    tx: Tx,
    item: LessonRow,
  ): Promise<{ lessonTitle: string; videos: ExamVideoChoice[] } | null> {
    const units = await this.repo.listUnits(tx, item.courseId);
    const all = await this.repo.listLessons(tx, item.courseId);
    const outline = units.flatMap((u) => all.filter((l) => l.unitId === u.id));
    const lesson = lessonBefore(outline, item.id);
    if (!lesson) return null;
    const videos = (await this.media.forLessons(tx, [lesson.id]))
      .map((m) => m.asset)
      .filter((a) => a.kind === 'VIDEO' && a.status === 'READY');
    return {
      lessonTitle: lesson.title,
      videos: videos.map((v, i) => ({ id: v.id, fileName: v.fileName, part: i + 1 })),
    };
  }

  /**
   * In a course with a fixed order (M3.4), the lesson or exam the student must finish before this
   * item; null when it is open. The team is never held back.
   */
  async waitsFor(
    tx: Tx,
    course: CourseRow,
    itemId: string,
    student: { userId: string; staff: boolean; holds: boolean },
  ): Promise<OrderStep | null> {
    if (student.staff || !course.fixedOrder) return null;
    return (await this.order.place(tx, course, student)).blocks.get(itemId) ?? null;
  }

  /** A teacher workspace by id, active or not, for lists across teachers (M3.3b). */
  workspaceById(
    tx: Tx,
    id: string,
  ): Promise<{ name: string; slug: string; status: string } | undefined> {
    return this.learning.workspaceById(tx, id);
  }

  /** An active teacher workspace by its page address, for students taking an exam (M3.2). */
  async workspace(tx: Tx, slug: string): Promise<WatchWorkspace | undefined> {
    return this.learning.activeWorkspace(tx, slug);
  }

  /**
   * An exam item with its course and unit. With `lock`, the course is locked first, like every
   * outline edit, so the exam is not deleted or moved while it changes.
   */
  exam(tx: Tx, lessonId: string, lock = false): Promise<ExamItem | undefined> {
    return this.item(tx, lessonId, 'EXAM', lock);
  }

  /** An assignment item with its course and unit (M3.5), locked like `exam`. */
  assignment(tx: Tx, lessonId: string, lock = false): Promise<ExamItem | undefined> {
    return this.item(tx, lessonId, 'ASSIGNMENT', lock);
  }

  /** A live class with its course and unit (M7.1), locked like `exam`. */
  live(tx: Tx, lessonId: string, lock = false): Promise<ExamItem | undefined> {
    return this.item(tx, lessonId, 'LIVE', lock);
  }

  /**
   * An item that holds questions: an exam, or an assignment (M3.5b, whose questions the caller
   * checks), locked like `exam`.
   */
  questioned(tx: Tx, lessonId: string, lock = false): Promise<ExamItem | undefined> {
    return this.item(tx, lessonId, ['EXAM', 'ASSIGNMENT'], lock);
  }

  /** A lesson (not an exam or assignment) with its course and unit, for help requests (M4.3). */
  lesson(tx: Tx, lessonId: string): Promise<ExamItem | undefined> {
    return this.item(tx, lessonId, 'LESSON', false);
  }

  private async item(
    tx: Tx,
    lessonId: string,
    kind: LessonKind | LessonKind[],
    lock: boolean,
  ): Promise<ExamItem | undefined> {
    const kinds = Array.isArray(kind) ? kind : [kind];
    const read = async () => {
      const row = await this.repo.findLesson(tx, lessonId);
      return row && kinds.includes(row.kind) ? row : undefined;
    };
    const found = await read();
    if (!found) return undefined;
    const course = lock
      ? await this.repo.lockCourse(tx, found.courseId)
      : await this.repo.findCourse(tx, found.courseId);
    // Read again under the lock: the item may have changed while waiting for it.
    const item = course && (lock ? await read() : found);
    const unit = item && (await this.repo.findUnit(tx, item.unitId));
    if (!course || !item || !unit) return undefined;
    // A center's teacher sees the exams and assignments of their own courses only (M5.3).
    const teacher = actingTeacherId();
    if (teacher && !(await this.repo.isCourseTeacher(tx, course.id, teacher))) return undefined;
    return { course, unitTitle: unit.title, item };
  }

  /**
   * Titles of exam and assignment items and their courses, for lists across courses (M3.3a).
   * Other items are left out.
   */
  async examTitles(tx: Tx, lessonIds: string[]): Promise<Map<string, ItemTitle>> {
    const courses = new Map<string, CourseRow | undefined>();
    const titles = new Map<string, ItemTitle>();
    for (const id of new Set(lessonIds)) {
      const item = await this.repo.findLesson(tx, id);
      if (!item || item.kind === 'LESSON' || item.kind === 'LIVE') continue;
      if (!courses.has(item.courseId)) {
        courses.set(item.courseId, await this.repo.findCourse(tx, item.courseId));
      }
      const course = courses.get(item.courseId);
      if (course) {
        titles.set(id, {
          title: item.title,
          kind: item.kind,
          courseId: course.id,
          courseTitle: course.title,
        });
      }
    }
    return titles;
  }

  /** New title and description of an item; its version moves and the course is marked changed. */
  async retitle(
    tx: Tx,
    item: LessonRow,
    input: { title: string; description: string | null },
  ): Promise<LessonRow> {
    if (item.title === input.title && item.description === input.description) return item;
    const updated = await this.repo.updateLesson(tx, item.id, {
      title: input.title,
      description: input.description,
      version: item.version + 1,
    });
    await this.repo.touchCourse(tx, item.courseId);
    return updated;
  }

  /** The courses the acting member works with, newest first. */
  async courses(tx: Tx): Promise<{ id: string; title: string }[]> {
    const teacherUserId = actingTeacherId() ?? undefined;
    const rows = await this.repo.listCourses(tx, { limit: 500, teacherUserId });
    return rows.map(({ id, title }) => ({ id, title }));
  }

  /** A course and what it holds, in order, for putting common questions on (M10.1). */
  async courseItems(
    tx: Tx,
    courseId: string,
  ): Promise<{ course: CourseRow; items: LessonRow[] } | undefined> {
    const course = await this.repo.findCourse(tx, courseId);
    const teacher = actingTeacherId();
    if (!course || (teacher && !(await this.repo.isCourseTeacher(tx, courseId, teacher)))) {
      return undefined;
    }
    const units = await this.repo.listUnits(tx, courseId);
    const all = await this.repo.listLessons(tx, courseId);
    return { course, items: units.flatMap((u) => all.filter((l) => l.unitId === u.id)) };
  }

  /** Marks the course as changed after an edit of one of its exams. */
  async touch(tx: Tx, courseId: string): Promise<void> {
    await this.repo.touchCourse(tx, courseId);
  }

  outline(
    item: LessonRow,
    exam: ExamOutlineInfo | null,
    assignment?: AssignmentOutlineInfo,
    live?: LiveOutlineInfo,
  ): LessonOutline {
    return toLesson(item, [], { exam, assignment, live });
  }
}
