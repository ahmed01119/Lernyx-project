import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { isLessonReleased, type OrderStep } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import type { Tx } from '../../../database/database.service.js';
import { orderBlocks } from '../domain/course-order.js';
import type { CourseRow } from '../infrastructure/content.schema.js';
import { ContentRepository } from '../infrastructure/content.repository.js';
import { LearningRepository } from '../infrastructure/learning.repository.js';
import { MediaRepository } from '../infrastructure/media.repository.js';
import { EXAM_ITEMS, type ExamItems } from './exam-items.port.js';

/** One student's place in a course, for its outline and its fixed order (M3.4, D88). */
export interface CoursePlace {
  /** Items finished: lessons watched or marked finished, exams submitted (and passed if needed). */
  finished: Set<string>;
  /** Item → what to finish first. Empty without a fixed order. */
  blocks: Map<string, OrderStep>;
}

/**
 * Works out what a student has finished in a course and, when the teacher keeps a fixed order,
 * which items wait for which. The team is never held back. Runs in the caller's transaction.
 */
@Injectable()
export class CourseOrder {
  constructor(
    private readonly content: ContentRepository,
    private readonly media: MediaRepository,
    private readonly learning: LearningRepository,
    @Inject(EXAM_ITEMS) private readonly exams: ExamItems,
  ) {}

  async place(
    tx: Tx,
    course: CourseRow,
    student: { userId: string; staff: boolean; holds: boolean },
  ): Promise<CoursePlace> {
    if (student.staff) return { finished: new Set(), blocks: new Map() };
    const units = await this.content.listUnits(tx, course.id);
    const all = await this.content.listLessons(tx, course.id);
    const examIds = all.filter((l) => l.kind === 'EXAM').map((l) => l.id);
    const summaries = await this.exams.summaries(tx, examIds);
    // In outline order, as the student sees it: released, and exams with questions.
    const items = units.flatMap((u) =>
      all.filter(
        (l) =>
          l.unitId === u.id &&
          isLessonReleased(course, l) &&
          (l.kind === 'LESSON' || (summaries.get(l.id)?.questionCount ?? 0) > 0),
      ),
    );
    const lessonIds = items.filter((l) => l.kind === 'LESSON').map((l) => l.id);
    const progress = await this.learning.lessonProgress(tx, student.userId, lessonIds);
    const finished = new Set([
      ...progress.filter((p) => p.completedAt).map((p) => p.lessonId),
      ...(await this.exams.finished(tx, student.userId, examIds)),
    ]);
    if (!course.fixedOrder) return { finished, blocks: new Map() };

    const withFiles = new Set(
      (await this.media.forLessons(tx, lessonIds))
        .filter((m) => m.asset.status === 'READY')
        .map((m) => m.lessonId),
    );
    const blocked = orderBlocks(
      items.map((l) => ({
        id: l.id,
        kind: l.kind,
        title: l.title,
        openable: student.holds || l.isFreePreview,
        counts: l.kind === 'EXAM' || withFiles.has(l.id),
        finished: finished.has(l.id),
      })),
    );
    return {
      finished,
      blocks: new Map(
        [...blocked].map(([id, b]) => [id, { id: b.id, kind: b.kind, title: b.title }]),
      ),
    };
  }
}

export const orderLocked = (courseId: string, before: OrderStep): AppError =>
  new AppError('ORDER_LOCKED', HttpStatus.FORBIDDEN, { extensions: { courseId, before } });
