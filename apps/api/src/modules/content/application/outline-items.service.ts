import { Injectable } from '@nestjs/common';
import type { ExamOutlineInfo, LessonOutline } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import { ContentRepository } from '../infrastructure/content.repository.js';
import { LearningRepository, type WatchWorkspace } from '../infrastructure/learning.repository.js';
import type { CourseRow, LessonRow } from '../infrastructure/content.schema.js';
import { toLesson } from './courses.service.js';

export interface ExamItem {
  course: CourseRow;
  unitTitle: string;
  item: LessonRow;
}

/**
 * The outline items the assessment module works on (M3.1): an exam's place, title and release
 * rules stay in the course outline. Every method runs in the caller's transaction.
 */
@Injectable()
export class OutlineItems {
  constructor(
    private readonly repo: ContentRepository,
    private readonly learning: LearningRepository,
  ) {}

  /** An active teacher workspace by its page address, for students taking an exam (M3.2). */
  async workspace(tx: Tx, slug: string): Promise<WatchWorkspace | undefined> {
    return this.learning.activeWorkspace(tx, slug);
  }

  /**
   * An exam item with its course and unit. With `lock`, the course is locked first, like every
   * outline edit, so the exam is not deleted or moved while it changes.
   */
  async exam(tx: Tx, lessonId: string, lock = false): Promise<ExamItem | undefined> {
    const found = await this.repo.findLesson(tx, lessonId, 'EXAM');
    if (!found) return undefined;
    const course = lock
      ? await this.repo.lockCourse(tx, found.courseId)
      : await this.repo.findCourse(tx, found.courseId);
    // Read again under the lock: the item may have changed while waiting for it.
    const item = course && (lock ? await this.repo.findLesson(tx, lessonId, 'EXAM') : found);
    const unit = item && (await this.repo.findUnit(tx, item.unitId));
    if (!course || !item || !unit) return undefined;
    return { course, unitTitle: unit.title, item };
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

  /** Marks the course as changed after an edit of one of its exams. */
  async touch(tx: Tx, courseId: string): Promise<void> {
    await this.repo.touchCourse(tx, courseId);
  }

  outline(item: LessonRow, exam: ExamOutlineInfo): LessonOutline {
    return toLesson(item, [], exam);
  }
}
