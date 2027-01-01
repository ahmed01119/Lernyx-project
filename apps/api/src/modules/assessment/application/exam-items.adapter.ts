import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AssignmentOutlineInfo,
  type ExamOutlineInfo,
  type LessonKind,
  type LiveOutlineInfo,
  liveState,
  passState,
} from '@edu/shared';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import type { Tx } from '../../../database/database.service.js';
import type { ExamItems } from '../../content/application/exam-items.port.js';
import {
  PHOTO_STORAGE,
  type PhotoStorage,
} from '../../public-page/application/photo-storage.port.js';
import { LiveRepository } from '../../live/infrastructure/live.repository.js';
import { AssignmentRepository } from '../infrastructure/assignment.repository.js';
import { ExamRepository } from '../infrastructure/exam.repository.js';

/** The course outline's view of exams, assignments and live classes (M7.1) (the content module's EXAM_ITEMS port). */
@Injectable()
export class ExamItemsAdapter implements ExamItems {
  private readonly logger = new Logger(ExamItemsAdapter.name);

  constructor(
    private readonly repo: ExamRepository,
    private readonly assignments: AssignmentRepository,
    private readonly live: LiveRepository,
    @Inject(ENV) private readonly env: Env,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
  ) {}

  get liveReady(): boolean {
    return !!this.env.LIVEKIT_URL;
  }

  async create(
    tx: Tx,
    item: { lessonId: string; workspaceId: string; kind: Exclude<LessonKind, 'LESSON'> },
  ): Promise<void> {
    const row = { lessonId: item.lessonId, workspaceId: item.workspaceId };
    if (item.kind === 'EXAM') await this.repo.insertExam(tx, row);
    else if (item.kind === 'LIVE') await this.live.insert(tx, row);
    else await this.assignments.insertAssignment(tx, row);
  }

  async liveSummaries(tx: Tx, lessonIds: string[]): Promise<Map<string, LiveOutlineInfo>> {
    return new Map(
      (await this.live.findMany(tx, lessonIds)).map((l) => [
        l.lessonId,
        {
          startsAt: l.startsAt?.toISOString() ?? null,
          durationMinutes: l.durationMinutes,
          state: liveState(l),
        },
      ]),
    );
  }

  async assignmentSummaries(
    tx: Tx,
    lessonIds: string[],
  ): Promise<Map<string, AssignmentOutlineInfo>> {
    const found = await this.assignments.findAssignments(tx, lessonIds);
    const ids = (type: 'UPLOAD' | 'QUESTIONS') =>
      found.filter((a) => a.type === type).map((a) => a.lessonId);
    const handIns = await this.assignments.counts(tx, ids('UPLOAD'));
    // Questions (M3.5b): marks and questions from its questions, waiting from sent answers.
    const answers = await this.assignments.answerCounts(tx, ids('QUESTIONS'));
    const totals = await this.repo.totals(tx, ids('QUESTIONS'));
    return new Map(
      found.map((a) => {
        const questions = a.type === 'QUESTIONS';
        const total = totals.get(a.lessonId);
        return [
          a.lessonId,
          {
            type: a.type,
            dueAt: a.dueAt?.toISOString() ?? null,
            maxScore: questions ? (total?.totalPoints ?? 0) : a.maxScore,
            questionCount: questions ? (total?.questionCount ?? 0) : 0,
            waiting: (questions ? answers : handIns).get(a.lessonId)?.waiting ?? 0,
          },
        ];
      }),
    );
  }

  async empty(tx: Tx, lessonIds: string[]): Promise<Set<string>> {
    const types = new Map(
      (await this.assignments.findAssignments(tx, lessonIds)).map((a) => [a.lessonId, a.type]),
    );
    const exams = await this.repo.findExams(tx, lessonIds);
    const totals = await this.repo.totals(
      tx,
      exams.map((e) => e.lessonId),
    );
    const empty = new Set<string>();
    // Exams and questions assignments without a question; an answer sheet keeps old questions.
    for (const e of exams) {
      if (types.get(e.lessonId) !== 'UPLOAD' && !totals.get(e.lessonId)?.questionCount) {
        empty.add(e.lessonId);
      }
    }
    const withExam = new Set(exams.map((e) => e.lessonId));
    for (const [id, type] of types) if (type === 'QUESTIONS' && !withExam.has(id)) empty.add(id);
    for (const l of await this.live.findMany(tx, lessonIds)) {
      if (!l.startsAt) empty.add(l.lessonId);
    }
    return empty;
  }

  async handInFiles(tx: Tx, lessonIds: string[]): Promise<string[]> {
    return this.assignments.fileIdsOf(tx, lessonIds);
  }

  async summaries(tx: Tx, lessonIds: string[]): Promise<Map<string, ExamOutlineInfo>> {
    const found = await this.repo.findExams(tx, lessonIds);
    const totals = await this.repo.totals(
      tx,
      found.map((e) => e.lessonId),
    );
    return new Map(
      found.map((e) => [
        e.lessonId,
        {
          questionCount: totals.get(e.lessonId)?.questionCount ?? 0,
          totalPoints: totals.get(e.lessonId)?.totalPoints ?? 0,
          durationMinutes: e.durationMinutes,
          afterMediaId: e.afterMediaId,
        },
      ]),
    );
  }

  async finished(tx: Tx, userId: string, lessonIds: string[]): Promise<Set<string>> {
    const rows = await this.repo.submittedBy(tx, userId, lessonIds);
    return new Set([
      ...rows
        .filter(
          (r) => passState(r.score ?? 0, r.maxScore ?? 0, r.pendingEssays, r.passPercent) !== false,
        )
        .map((r) => r.examId),
      ...(await this.assignments.handedIn(tx, userId, lessonIds)),
    ]);
  }

  async release(tx: Tx, lessonIds: string[]): Promise<string[]> {
    return this.repo.deleteQuestions(tx, await this.repo.questionIdsOf(tx, lessonIds));
  }

  async removeImages(refs: string[]): Promise<void> {
    for (const ref of refs) {
      await this.photos.remove(ref).catch((error: unknown) => {
        this.logger.warn(`Could not remove question picture ${ref}: ${String(error)}`);
      });
    }
  }
}
