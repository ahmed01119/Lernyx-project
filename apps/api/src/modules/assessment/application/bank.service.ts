import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  BANK_PAGE_SIZE,
  type BankPage,
  type BankQuestion,
  type bankQuerySchema,
  type bankQuestionSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import {
  PHOTO_STORAGE,
  type PhotoStorage,
} from '../../public-page/application/photo-storage.port.js';
import { TaxonomyRepository } from '../../taxonomy/infrastructure/taxonomy.repository.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { type BankEntry, BankRepository } from '../infrastructure/bank.repository.js';
import { ExamRepository } from '../infrastructure/exam.repository.js';
import { bankAuthor } from './bank-author.js';
import { ExamItemsAdapter } from './exam-items.adapter.js';
import { choices, questionFields, questionImage, questionView } from './question-content.js';

type BankInput = z.output<typeof bankQuestionSchema>;
type BankQuery = z.output<typeof bankQuerySchema>;

/**
 * The question bank (M9.1, D116): questions kept apart from any exam, to be copied into exams
 * (`ExamsService.addFromBank`). Nothing done here touches an exam. Permissions are checked by the
 * controller.
 */
@Injectable()
export class BankService {
  constructor(
    private readonly database: DatabaseService,
    private readonly bank: BankRepository,
    private readonly repo: ExamRepository,
    private readonly taxonomy: TaxonomyRepository,
    private readonly files: ExamItemsAdapter,
    private readonly audit: AuditLogWriter,
    @Inject(PHOTO_STORAGE) private readonly photos: PhotoStorage,
  ) {}

  async list({ page, ...query }: BankQuery): Promise<BankPage> {
    const filter = { ...query, authorId: bankAuthor() };
    return this.database.transaction(async (tx) => ({
      items: await this.views(
        tx,
        await this.bank.list(tx, filter, BANK_PAGE_SIZE, (page - 1) * BANK_PAGE_SIZE),
      ),
      total: await this.bank.total(tx, filter),
      page,
      pageSize: BANK_PAGE_SIZE,
      topics: await this.bank.topics(tx, {
        gradeLevelId: filter.gradeLevelId,
        subjectId: filter.subjectId,
        authorId: filter.authorId,
      }),
    }));
  }

  add(input: BankInput): Promise<BankQuestion> {
    return this.database.transaction((tx) => this.addIn(tx, input));
  }

  /** As part of a larger change; `fromAi` when it began as a draft (M10.3a). */
  async addIn(tx: Tx, input: BankInput, fromAi = false): Promise<BankQuestion> {
    const actor = actingMember();
    await this.checkGradeAndSubject(tx, input);
    const question = await this.repo.insertQuestion(tx, {
      workspaceId: actor.workspaceId,
      createdByUserId: actor.userId,
      ...questionFields(input),
    });
    await this.repo.setOptions(tx, question, choices(input));
    await this.bank.insert(tx, {
      questionId: question.id,
      workspaceId: actor.workspaceId,
      fromAi,
      ...bankFields(input),
    });
    return this.view(tx, question.id);
  }

  /** Changes the bank's question; the copies in exams stay as they are. */
  async update(id: string, input: BankInput): Promise<BankQuestion> {
    return this.database.transaction(async (tx) => {
      const { bank, question } = await this.entry(tx, id);
      if (bank.gradeLevelId !== input.gradeLevelId || bank.subjectId !== input.subjectId) {
        await this.checkGradeAndSubject(tx, input);
      }
      await this.repo.updateQuestion(tx, id, questionFields(input));
      await this.repo.setOptions(tx, question, choices(input));
      await this.bank.update(tx, id, bankFields(input));
      return this.view(tx, id);
    });
  }

  /** Takes a question out of the bank; the copies in exams stay. */
  async remove(id: string): Promise<void> {
    const images = await this.database.transaction(async (tx) => {
      const { question } = await this.entry(tx, id);
      const images = await this.repo.deleteQuestions(tx, [id]);
      await this.audit.record(tx, {
        action: 'assessment.bank.delete',
        entityType: 'question',
        entityId: id,
        before: { kind: question.kind, body: question.body.slice(0, 200) },
      });
      return images;
    });
    await this.files.removeImages(images);
  }

  /** Puts a picture on a question, replacing the one it had. */
  async setImage(id: string, bytes: Uint8Array): Promise<BankQuestion> {
    const { workspaceId } = actingMember();
    // Fail early, before the picture is read and stored.
    await this.database.transaction((tx) => this.entry(tx, id));
    const ref = await this.photos.save(workspaceId, await questionImage(bytes), 'image/webp');
    try {
      return await this.changeImage(id, ref);
    } catch (error) {
      await this.files.removeImages([ref]);
      throw error;
    }
  }

  removeImage(id: string): Promise<BankQuestion> {
    return this.changeImage(id, null);
  }

  // ---- Helpers ----

  private async changeImage(id: string, imageRef: string | null): Promise<BankQuestion> {
    const { view, old } = await this.database.transaction(async (tx) => {
      const { question } = await this.entry(tx, id);
      await this.repo.updateQuestion(tx, id, { imageRef });
      return { view: await this.view(tx, id), old: question.imageRef };
    });
    if (old) await this.files.removeImages([old]);
    return view;
  }

  /** The question, locked until the change is done. */
  private async entry(tx: Tx, id: string): Promise<BankEntry> {
    const entry = await this.bank.find(tx, id, { authorId: bankAuthor(), lock: true });
    if (!entry) throw new AppError('QUESTION_NOT_FOUND', HttpStatus.NOT_FOUND);
    return entry;
  }

  private async view(tx: Tx, id: string): Promise<BankQuestion> {
    const [view] = await this.views(tx, await this.bank.findMany(tx, [id]));
    return view;
  }

  private async views(tx: Tx, entries: BankEntry[]): Promise<BankQuestion[]> {
    const ids = entries.map((e) => e.question.id);
    const options = await this.repo.optionsOf(tx, ids);
    const uses = await this.bank.uses(tx, ids);
    return entries.map(({ bank, question }) => ({
      ...questionView(question, options.get(question.id) ?? [], bank.points, this.photos),
      gradeLevelId: bank.gradeLevelId,
      subjectId: bank.subjectId,
      topic: bank.topic,
      difficulty: bank.difficulty,
      usedIn: uses.get(question.id) ?? 0,
      fromAi: bank.fromAi,
    }));
  }

  /** As for a course (M1.1): a grade in use, and a subject that grade studies. */
  async checkGradeAndSubject(
    tx: Tx,
    input: Pick<BankInput, 'gradeLevelId' | 'subjectId'>,
  ): Promise<void> {
    const errors: { field: string; code: string }[] = [];
    if (!(await this.taxonomy.isActiveGrade(tx, input.gradeLevelId))) {
      errors.push({ field: 'gradeLevelId', code: 'INVALID' });
    }
    if (
      !(await this.taxonomy.isActiveSubject(tx, input.subjectId)) ||
      !(await this.taxonomy.gradeStudies(tx, input.gradeLevelId, input.subjectId))
    ) {
      errors.push({ field: 'subjectId', code: 'INVALID' });
    }
    if (errors.length) throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, { errors });
  }
}

function bankFields(input: BankInput) {
  return {
    gradeLevelId: input.gradeLevelId,
    subjectId: input.subjectId,
    topic: input.topic || null,
    difficulty: input.difficulty,
    points: input.points,
  };
}
