import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  EXAM_LIMITS,
  QUESTION_IMAGE_SOURCE_MAX_BYTES,
  type ExamDetail,
  type examSettingsSchema,
  type questionOrderSchema,
  type questionSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { type ExamItem, OutlineItems } from '../../content/application/outline-items.service.js';
import {
  PHOTO_STORAGE,
  type PhotoStorage,
} from '../../public-page/application/photo-storage.port.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { readQuestionImage } from '../domain/question-image.js';
import { AssignmentRepository } from '../infrastructure/assignment.repository.js';
import { AttemptRepository } from '../infrastructure/attempt.repository.js';
import { ExamRepository, type PlacedQuestion } from '../infrastructure/exam.repository.js';
import type { ExamRow } from '../infrastructure/exam.schema.js';
import { ExamItemsAdapter } from './exam-items.adapter.js';

type ExamSettings = z.output<typeof examSettingsSchema>;
type QuestionInput = z.output<typeof questionSchema>;
type QuestionOrder = z.output<typeof questionOrderSchema>;

/**
 * The teacher's side of an exam (M3.1): its settings and questions. Every change locks the course
 * first, like outline edits, so an exam is never changed while it is moved or deleted. Permissions
 * are checked by the controller.
 */
@Injectable()
export class ExamsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ExamRepository,
    private readonly attempts: AttemptRepository,
    private readonly assignments: AssignmentRepository,
    private readonly items: OutlineItems,
    private readonly summaries: ExamItemsAdapter,
    private readonly audit: AuditLogWriter,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
  ) {}

  async get(examId: string): Promise<ExamDetail> {
    return this.database.transaction(async (tx) => {
      const { found, exam } = await this.exam(tx, examId, false);
      return this.detail(tx, found, exam);
    });
  }

  async updateSettings(examId: string, input: ExamSettings): Promise<ExamDetail> {
    return this.database.transaction(async (tx) => {
      const { found, exam } = await this.exam(tx, examId, true, true);
      if (exam.version !== input.version) {
        throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
          extensions: { currentVersion: exam.version },
        });
      }
      // A video of the lesson just before the exam, or none (M3.4b).
      if (input.afterMediaId) {
        const choices = await this.items.videoChoices(tx, found.item);
        if (!choices?.videos.some((v) => v.id === input.afterMediaId)) {
          throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
            errors: [{ field: 'afterMediaId', code: 'INVALID' }],
          });
        }
      }
      const item = await this.items.retitle(tx, found.item, {
        title: input.title,
        description: input.instructions || null,
      });
      const updated = await this.repo.updateExam(tx, examId, {
        durationMinutes: input.durationMinutes,
        opensAt: input.opensAt ? new Date(input.opensAt) : null,
        closesAt: input.closesAt ? new Date(input.closesAt) : null,
        maxAttempts: input.maxAttempts,
        shuffleQuestions: input.shuffleQuestions,
        shuffleOptions: input.shuffleOptions,
        reveal: input.reveal,
        passPercent: input.passPercent,
        afterMediaId: input.afterMediaId,
        version: exam.version + 1,
      });
      await this.items.touch(tx, found.course.id);
      await this.audit.record(tx, {
        action: 'assessment.exam.settings',
        entityType: 'exam',
        entityId: examId,
        before: settingsOf(exam),
        after: settingsOf(updated),
      });
      return this.detail(tx, { ...found, item }, updated);
    });
  }

  async addQuestion(examId: string, input: QuestionInput): Promise<ExamDetail> {
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      const { found, exam } = await this.exam(tx, examId, true);
      const last = await this.repo.lastPosition(tx, examId);
      const count = (await this.repo.questionIdsOf(tx, [examId])).length;
      if (count >= EXAM_LIMITS.questions) {
        throw new AppError('EXAM_LIMIT_REACHED', HttpStatus.CONFLICT, {
          extensions: { limit: EXAM_LIMITS.questions },
        });
      }
      const question = await this.repo.insertQuestion(tx, {
        workspaceId: actor.workspaceId,
        createdByUserId: actor.userId,
        ...questionFields(input),
      });
      await this.repo.setOptions(tx, question, choices(input));
      await this.repo.place(tx, {
        workspaceId: actor.workspaceId,
        examId,
        questionId: question.id,
        points: input.points,
        position: last === null ? 0 : last + 1,
      });
      await this.items.touch(tx, found.course.id);
      return this.detail(tx, found, exam);
    });
  }

  async updateQuestion(
    examId: string,
    questionId: string,
    input: QuestionInput,
  ): Promise<ExamDetail> {
    return this.database.transaction(async (tx) => {
      const { found, exam } = await this.exam(tx, examId, true);
      const { placement, question } = await this.placement(tx, examId, questionId);
      await this.repo.updateQuestion(tx, questionId, questionFields(input));
      await this.repo.setOptions(tx, question, choices(input));
      if (placement.points !== input.points) {
        await this.repo.setPoints(tx, placement.id, input.points);
      }
      await this.items.touch(tx, found.course.id);
      return this.detail(tx, found, exam);
    });
  }

  async removeQuestion(examId: string, questionId: string): Promise<ExamDetail> {
    const { detail, images } = await this.database.transaction(async (tx) => {
      const { found, exam } = await this.exam(tx, examId, true);
      const { question } = await this.placement(tx, examId, questionId);
      const images = await this.repo.deleteQuestions(tx, [questionId]);
      await this.items.touch(tx, found.course.id);
      await this.audit.record(tx, {
        action: 'assessment.question.delete',
        entityType: 'exam',
        entityId: examId,
        before: { questionId, kind: question.kind, body: question.body.slice(0, 200) },
      });
      return { detail: await this.detail(tx, found, exam), images };
    });
    await this.summaries.removeImages(images);
    return detail;
  }

  /** Applies a whole new order; refused when the client's list is out of date. */
  async reorder(examId: string, input: QuestionOrder): Promise<ExamDetail> {
    return this.database.transaction(async (tx) => {
      const { found, exam } = await this.exam(tx, examId, true);
      const current = new Set(await this.repo.questionIdsOf(tx, [examId]));
      const given = input.questionIds;
      if (
        given.length !== current.size ||
        new Set(given).size !== given.length ||
        !given.every((id) => current.has(id))
      ) {
        throw new AppError('QUESTIONS_CHANGED', HttpStatus.CONFLICT);
      }
      await this.repo.order(tx, examId, given);
      await this.items.touch(tx, found.course.id);
      return this.detail(tx, found, exam);
    });
  }

  /** Puts a picture on a question, replacing the one it had. */
  async setImage(examId: string, questionId: string, bytes: Uint8Array): Promise<ExamDetail> {
    if (bytes.length > QUESTION_IMAGE_SOURCE_MAX_BYTES) {
      throw new AppError('QUESTION_IMAGE_TOO_LARGE', HttpStatus.PAYLOAD_TOO_LARGE, {
        extensions: { limitBytes: QUESTION_IMAGE_SOURCE_MAX_BYTES },
      });
    }
    const { workspaceId } = actingMember();
    // Fail early, before the picture is read and stored.
    await this.get(examId);
    const image = await readQuestionImage(bytes);
    if (!image) throw new AppError('QUESTION_IMAGE_INVALID', HttpStatus.UNPROCESSABLE_ENTITY);
    const ref = await this.photos.save(workspaceId, image, 'image/webp');
    try {
      const { detail, old } = await this.database.transaction(async (tx) => {
        const { found, exam } = await this.exam(tx, examId, true);
        const { question } = await this.placement(tx, examId, questionId);
        await this.repo.updateQuestion(tx, questionId, { imageRef: ref });
        await this.items.touch(tx, found.course.id);
        return { detail: await this.detail(tx, found, exam), old: question.imageRef };
      });
      if (old) await this.summaries.removeImages([old]);
      return detail;
    } catch (error) {
      await this.summaries.removeImages([ref]);
      throw error;
    }
  }

  async removeImage(examId: string, questionId: string): Promise<ExamDetail> {
    const { detail, old } = await this.database.transaction(async (tx) => {
      const { found, exam } = await this.exam(tx, examId, true);
      const { question } = await this.placement(tx, examId, questionId);
      if (question.imageRef) {
        await this.repo.updateQuestion(tx, questionId, { imageRef: null });
        await this.items.touch(tx, found.course.id);
      }
      return { detail: await this.detail(tx, found, exam), old: question.imageRef };
    });
    if (old) await this.summaries.removeImages([old]);
    return detail;
  }

  // ---- Helpers ----

  /**
   * The exam, or the questions of a questions assignment (M3.5b) unless `examOnly`: its settings
   * are the assignment's.
   */
  private async exam(
    tx: Tx,
    examId: string,
    lock: boolean,
    examOnly = false,
  ): Promise<{ found: ExamItem; exam: ExamRow }> {
    const found = examOnly
      ? await this.items.exam(tx, examId, lock)
      : await this.items.questioned(tx, examId, lock);
    const exam = found && (await this.repo.findExam(tx, examId));
    if (found?.item.kind === 'ASSIGNMENT') {
      const assignment = await this.assignments.findAssignment(tx, examId);
      if (!exam || assignment?.type !== 'QUESTIONS') {
        throw new AppError('ASSIGNMENT_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
    }
    if (!found || !exam) throw new AppError('EXAM_NOT_FOUND', HttpStatus.NOT_FOUND);
    return { found, exam };
  }

  private async placement(tx: Tx, examId: string, questionId: string) {
    const row = await this.repo.placement(tx, examId, questionId);
    if (!row) throw new AppError('QUESTION_NOT_FOUND', HttpStatus.NOT_FOUND);
    return row;
  }

  private async detail(tx: Tx, found: ExamItem, exam: ExamRow): Promise<ExamDetail> {
    // Read again: the questions or settings may have just changed.
    const fresh = (await this.repo.findExam(tx, exam.lessonId)) ?? exam;
    const placed = await this.repo.placed(tx, exam.lessonId);
    const totalPoints = placed.reduce((sum, p) => sum + p.placement.points, 0);
    return {
      id: exam.lessonId,
      courseId: found.course.id,
      courseTitle: found.course.title,
      unitTitle: found.unitTitle,
      item: this.items.outline(found.item, {
        questionCount: placed.length,
        totalPoints,
        durationMinutes: fresh.durationMinutes,
        afterMediaId: fresh.afterMediaId,
      }),
      instructions: found.item.description ?? '',
      durationMinutes: fresh.durationMinutes,
      opensAt: fresh.opensAt?.toISOString() ?? null,
      closesAt: fresh.closesAt?.toISOString() ?? null,
      maxAttempts: fresh.maxAttempts,
      shuffleQuestions: fresh.shuffleQuestions,
      shuffleOptions: fresh.shuffleOptions,
      reveal: fresh.reveal,
      passPercent: fresh.passPercent,
      afterMediaId: fresh.afterMediaId,
      videoChoices:
        found.item.kind === 'EXAM' ? await this.items.videoChoices(tx, found.item) : null,
      version: fresh.version,
      totalPoints,
      attemptCount: await this.attempts.finishedCount(tx, exam.lessonId),
      questions: placed.map((p) => this.question(p)),
    };
  }

  private question({
    placement,
    question,
    options,
  }: PlacedQuestion): ExamDetail['questions'][number] {
    return {
      id: question.id,
      kind: question.kind,
      body: question.body,
      imageUrl: question.imageRef ? this.photos.url(question.imageRef) : null,
      points: placement.points,
      explanation: question.explanation,
      answer: question.answer,
      options: options.map((o) => ({ id: o.id, body: o.body, isCorrect: o.isCorrect })),
    };
  }
}

function questionFields(input: QuestionInput) {
  return {
    kind: input.kind,
    body: input.body,
    explanation: input.explanation || null,
    answer: input.kind === 'TRUE_FALSE' ? input.answer : null,
  };
}

function choices(input: QuestionInput): { body: string; isCorrect: boolean }[] {
  return input.kind === 'SINGLE' || input.kind === 'MULTIPLE' ? input.options : [];
}

function settingsOf(exam: ExamRow) {
  return {
    durationMinutes: exam.durationMinutes,
    opensAt: exam.opensAt?.toISOString() ?? null,
    closesAt: exam.closesAt?.toISOString() ?? null,
    maxAttempts: exam.maxAttempts,
    shuffleQuestions: exam.shuffleQuestions,
    shuffleOptions: exam.shuffleOptions,
    reveal: exam.reveal,
    passPercent: exam.passPercent,
    afterMediaId: exam.afterMediaId,
  };
}
