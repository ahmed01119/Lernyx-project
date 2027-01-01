import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { COMPLETE_RATIO, isLessonReleased, type OrderStep } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import type { Tx } from '../../../database/database.service.js';
import { type OrderEntry, orderBlocks, splitAtVideos } from '../domain/course-order.js';
import { videoTies } from '../domain/video-exams.js';
import type { MediaAssetRow } from '../infrastructure/media.schema.js';
import type { CourseRow } from '../infrastructure/content.schema.js';
import { ContentRepository } from '../infrastructure/content.repository.js';
import { LearningRepository } from '../infrastructure/learning.repository.js';
import { MediaRepository } from '../infrastructure/media.repository.js';
import { EXAM_ITEMS, type ExamItems } from './exam-items.port.js';

/** One student's place in a course, for its outline and its fixed order (M3.4, D88). */
export interface CoursePlace {
  /**
   * Items finished: lessons watched or marked finished, exams submitted (and passed if needed),
   * assignments handed in.
   */
  finished: Set<string>;
  /** Item → what to finish first. Empty without a fixed order. */
  blocks: Map<string, OrderStep>;
  /** Video → what to finish first, for videos after an exam in their lesson (M3.4b). */
  videoBlocks: Map<string, OrderStep>;
  /** Exam → the lesson and video it follows, for the ties that hold (M3.4b). */
  ties: Map<string, { lessonId: string; videoId: string }>;
}

/**
 * Works out what a student has finished in a course and, when the teacher keeps a fixed order,
 * which items and videos wait for which. The team is never held back. Runs in the caller's
 * transaction.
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
    const units = await this.content.listUnits(tx, course.id);
    const all = await this.content.listLessons(tx, course.id);
    const outline = units.flatMap((u) => all.filter((l) => l.unitId === u.id));
    const examIds = all.filter((l) => l.kind === 'EXAM').map((l) => l.id);
    const summaries = await this.exams.summaries(tx, examIds);
    const empty = await this.exams.empty(
      tx,
      all.filter((l) => l.kind !== 'LESSON').map((l) => l.id),
    );
    const files = (
      await this.media.forLessons(
        tx,
        all.filter((l) => l.kind === 'LESSON').map((l) => l.id),
      )
    ).filter((m) => m.asset.status === 'READY');
    const videosOf = new Map<string, MediaAssetRow[]>();
    for (const f of files.filter((m) => m.asset.kind === 'VIDEO')) {
      videosOf.set(f.lessonId, [...(videosOf.get(f.lessonId) ?? []), f.asset]);
    }
    const ties = videoTies(
      outline,
      new Map(examIds.map((id) => [id, summaries.get(id)?.afterMediaId ?? null])),
      new Map([...videosOf].map(([id, videos]) => [id, videos.map((v) => v.id)])),
    );
    const none = { blocks: new Map(), videoBlocks: new Map(), ties };
    if (student.staff) return { finished: new Set(), ...none };

    // In outline order, as the student sees it: released, and exams and questions with questions.
    const items = outline.filter((l) => isLessonReleased(course, l) && !empty.has(l.id));
    const lessonIds = items.filter((l) => l.kind === 'LESSON').map((l) => l.id);
    const progress = await this.learning.lessonProgress(tx, student.userId, lessonIds);
    const finished = new Set([
      ...progress.filter((p) => p.completedAt).map((p) => p.lessonId),
      // Exams passed or submitted, and assignments handed in (M3.5).
      ...(await this.exams.finished(
        tx,
        student.userId,
        items.filter((l) => l.kind !== 'LESSON').map((l) => l.id),
      )),
    ]);
    if (!course.fixedOrder) return { finished, ...none };

    const withFiles = new Set(files.map((m) => m.lessonId));
    const split = [...ties.values()].flatMap((t) => videosOf.get(t.lessonId) ?? []);
    const watched = new Map(
      (
        await this.learning.mediaProgress(
          tx,
          student.userId,
          split.map((v) => v.id),
        )
      ).map((p) => [p.mediaAssetId, p.watchedSeconds]),
    );
    const { entries, partOf } = splitAtVideos(
      // A live class has its time, not its turn (D108): it waits for nothing and holds no one back.
      items
        .flatMap((l) => (l.kind === 'LIVE' ? [] : [{ ...l, kind: l.kind }]))
        .map((l) => ({
          id: l.id,
          kind: l.kind,
          title: l.title,
          openable: student.holds || l.isFreePreview,
          // An assignment holds no one back (D89).
          counts: l.kind === 'EXAM' || (l.kind === 'LESSON' && withFiles.has(l.id)),
          finished: finished.has(l.id),
        })),
      ties,
      new Map(
        [...videosOf].map(([id, videos]) => [
          id,
          videos.map((v) => ({
            id: v.id,
            finished:
              (v.durationSeconds ?? 0) > 0 &&
              (watched.get(v.id) ?? 0) >= (v.durationSeconds ?? 0) * COMPLETE_RATIO,
          })),
        ]),
      ),
    );
    const blocked = orderBlocks(entries);
    const step = (b: OrderEntry): OrderStep => ({
      id: b.lessonId ?? b.id,
      kind: b.kind,
      title: b.title,
    });
    const blocks = new Map<string, OrderStep>();
    for (const [id, b] of blocked) if (!id.includes('@')) blocks.set(id, step(b));
    const videoBlocks = new Map<string, OrderStep>();
    for (const [videoId, partId] of partOf) {
      const b = blocked.get(partId);
      if (b) videoBlocks.set(videoId, step(b));
    }
    return { finished, blocks, videoBlocks, ties };
  }
}

export const orderLocked = (courseId: string, before: OrderStep): AppError =>
  new AppError('ORDER_LOCKED', HttpStatus.FORBIDDEN, { extensions: { courseId, before } });
