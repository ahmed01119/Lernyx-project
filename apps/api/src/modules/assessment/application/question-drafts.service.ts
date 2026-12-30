import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type BankQuestion,
  type bankQuestionSchema,
  type DraftedQuestions,
  type ErrorCode,
  QUESTION_DRAFT_LIMITS,
  type QuestionDraft,
  type QuestionDrafts,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { type AiCost, AiNotSent, NO_COST } from '../../ai/application/ai-cost.js';
import { AiLedger, type AiRefusal } from '../../ai/application/ai-ledger.js';
import { TaxonomyRepository } from '../../taxonomy/infrastructure/taxonomy.repository.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import {
  type DraftedQuestion,
  type DraftRequest,
  usableDrafts,
} from '../domain/question-drafts.js';
import { BankRepository } from '../infrastructure/bank.repository.js';
import type { QuestionDraftRow } from '../infrastructure/exam.schema.js';
import { QuestionDraftRepository } from '../infrastructure/question-draft.repository.js';
import { bankAuthor } from './bank-author.js';
import { BankService } from './bank.service.js';
import {
  QUESTION_WRITER,
  type QuestionBrief,
  type QuestionsOutcome,
  type QuestionWriter,
} from './question-writer.port.js';

/** The questions sent so that they are not written again: the newest, each cut short. */
const KNOWN = { count: 40, letters: 300 };

const REFUSED: Record<AiRefusal, ErrorCode> = {
  BUDGET: 'AI_LIMIT',
  MONTH: 'QUESTION_DRAFTS_LIMIT',
  OPEN: 'QUESTION_DRAFTS_RUNNING',
};

/**
 * Questions drafted with AI for the bank (M10.3a, D121). Drafts belong to the member who asked for
 * them, and enter the bank only when that member accepts each one. The controller checks
 * `assessment.question.manage`.
 */
@Injectable()
export class QuestionDraftsService {
  private readonly logger = new Logger(QuestionDraftsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly drafts: QuestionDraftRepository,
    private readonly bank: BankService,
    private readonly questions: BankRepository,
    private readonly taxonomy: TaxonomyRepository,
    private readonly ledger: AiLedger,
    private readonly audit: AuditLogWriter,
    @Inject(QUESTION_WRITER) private readonly writer: QuestionWriter | null,
  ) {}

  list(): Promise<QuestionDrafts> {
    return this.database.transaction((tx) => this.view(tx));
  }

  /** Has AI write questions. They are kept even if whoever asked has left the page. */
  async write(request: DraftRequest): Promise<DraftedQuestions> {
    const member = actingMember();
    const { workspaceId, userId } = member;
    const { writer } = this;
    if (!writer) throw refused('AI_UNAVAILABLE');
    const { brief, known } = await this.database.transaction(async (tx) => {
      if (!(await this.ledger.isOn(tx, workspaceId, 'QUESTIONS'))) throw refused('AI_UNAVAILABLE');
      await this.bank.checkGradeAndSubject(tx, request);
      const waiting = await this.drafts.list(tx, member);
      if (waiting.length + request.count > QUESTION_DRAFT_LIMITS.waiting) {
        throw refused('QUESTION_DRAFTS_WAITING', { limit: QUESTION_DRAFT_LIMITS.waiting });
      }
      return this.brief(tx, request, waiting);
    });

    const run = await this.ledger.reserve({
      workspaceId,
      feature: 'QUESTIONS',
      subject: userId,
      model: writer.model,
      costMicros: writer.ceiling(brief),
      perMonth: QUESTION_DRAFT_LIMITS.perMonth,
    });
    if ('refused' in run) {
      throw refused(REFUSED[run.refused], { limit: QUESTION_DRAFT_LIMITS.perMonth });
    }

    const { questions, error, usage } = await this.ask(writer, brief, request, known);
    const { gradeLevelId, subjectId, topic, difficulty } = request;
    // The cost is kept whatever came back.
    await this.database.transaction(async (tx) => {
      await this.ledger.update(tx, run.id, {
        state: error ? 'FAILED' : 'DONE',
        ...usage,
        results: questions.length,
        error,
        finishedAt: new Date(),
      });
      if (error) return;
      await this.drafts.insert(
        tx,
        member,
        questions.map((question) => ({
          gradeLevelId,
          subjectId,
          topic: topic || null,
          difficulty,
          question,
        })),
      );
    });
    if (error) {
      this.logger.warn(`Drafting questions failed (${run.id}): ${error}`);
      throw new AppError('QUESTION_DRAFTS_FAILED', HttpStatus.BAD_GATEWAY);
    }
    return { ...(await this.list()), made: questions.length };
  }

  /** Puts a draft in the bank, as the member left it after reading it. */
  async accept(id: string, input: z.output<typeof bankQuestionSchema>): Promise<BankQuestion> {
    return this.database.transaction(async (tx) => {
      await this.take(tx, id);
      return this.bank.addIn(tx, input, true);
    });
  }

  async dismiss(id: string): Promise<void> {
    await this.database.transaction((tx) => this.take(tx, id));
  }

  /** The owner alone decides whether AI is used. */
  async turn(enabled: boolean): Promise<void> {
    const { workspaceId, userId, permissions } = actingMember();
    if (!permissions.includes('ownership.transfer')) {
      throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN);
    }
    if (enabled && !this.writer) throw refused('AI_UNAVAILABLE');
    await this.database.transaction(async (tx) => {
      if ((await this.ledger.isOn(tx, workspaceId, 'QUESTIONS')) === enabled) return;
      await this.ledger.turn(tx, workspaceId, 'QUESTIONS', enabled, userId);
      await this.audit.record(tx, {
        action: enabled ? 'assessment.drafts.ai_on' : 'assessment.drafts.ai_off',
        entityType: 'workspace',
        entityId: workspaceId,
      });
    });
  }

  // ---- Helpers ----

  private async take(tx: Tx, id: string): Promise<void> {
    if (!(await this.drafts.remove(tx, actingMember(), id))) {
      throw new AppError('QUESTION_DRAFT_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
  }

  private async brief(
    tx: Tx,
    request: DraftRequest,
    waiting: QuestionDraftRow[],
  ): Promise<{ brief: QuestionBrief; known: string[] }> {
    const { gradeLevelId, subjectId, topic } = request;
    const place = await this.taxonomy.describe(tx, gradeLevelId, subjectId);
    if (!place) throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST);
    const known = [
      ...waiting
        .filter(
          (d) =>
            d.gradeLevelId === gradeLevelId &&
            d.subjectId === subjectId &&
            (!topic || d.topic === topic),
        )
        .map((d) => d.question.body),
      ...(await this.questions.wordings(
        tx,
        { gradeLevelId, subjectId, topic: topic || undefined, authorId: bankAuthor() },
        KNOWN.count,
      )),
    ].slice(0, KNOWN.count);
    const { difficulty, kind, count, language, text } = request;
    return {
      known,
      brief: {
        ...place,
        topic,
        difficulty,
        kind,
        count,
        language,
        text,
        known: known.map((body) => body.slice(0, KNOWN.letters)),
      },
    };
  }

  /** The questions that can be shown, why there are none, and the cost (null: not known). */
  private async ask(
    writer: QuestionWriter,
    brief: QuestionBrief,
    request: DraftRequest,
    known: string[],
  ): Promise<{ questions: DraftedQuestion[]; error: string | null; usage: AiCost | null }> {
    let outcome: QuestionsOutcome;
    try {
      outcome = await writer.write(brief);
    } catch (error) {
      if (error instanceof AiNotSent) {
        return { questions: [], error: error.message, usage: NO_COST };
      }
      // The line broke: they may have been written, so the most it can cost stays counted.
      return { questions: [], error: error instanceof Error ? error.name : 'unknown', usage: null };
    }
    const { usage } = outcome;
    if (outcome.state === 'FAILED') return { questions: [], error: outcome.reason, usage };
    const questions = usableDrafts(outcome.questions, request, known);
    return { questions, error: questions.length ? null : 'none_usable', usage };
  }

  private async view(tx: Tx): Promise<QuestionDrafts> {
    const member = actingMember();
    const used = await this.ledger.usedThisMonth(tx, member.workspaceId, 'QUESTIONS');
    return {
      items: (await this.drafts.list(tx, member)).map(draftView),
      ai: {
        available: !!this.writer,
        enabled: !!this.writer && (await this.ledger.isOn(tx, member.workspaceId, 'QUESTIONS')),
        left: Math.max(0, QUESTION_DRAFT_LIMITS.perMonth - used),
      },
    };
  }
}

function draftView({ question, ...row }: QuestionDraftRow): QuestionDraft {
  return {
    id: row.id,
    kind: question.kind,
    body: question.body,
    imageUrl: null,
    points: question.points,
    explanation: question.explanation,
    answer: question.answer,
    options: question.options.map((o, i) => ({ id: `${row.id}-${i}`, ...o })),
    gradeLevelId: row.gradeLevelId,
    subjectId: row.subjectId,
    topic: row.topic,
    difficulty: row.difficulty,
  };
}

const refused = (code: ErrorCode, extensions?: Record<string, unknown>) =>
  new AppError(code, HttpStatus.CONFLICT, extensions && { extensions });
