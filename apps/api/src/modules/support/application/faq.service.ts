import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type CreateFaq,
  type Faq,
  FAQ_LIMITS,
  FAQ_PAGE_SIZE,
  type FaqAi,
  type faqListSchema,
  type FaqPage,
  type FaqPlace,
  type FaqRequests,
  type UpdateFaq,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AiLedger } from '../../ai/application/ai-ledger.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { FaqRepository, type FaqView, readSince } from '../infrastructure/faq.repository.js';
import { HelpView } from './help-view.js';

/** Whether AI is set up here (`AI_MODE`); the worker holds the drafter itself. */
export const FAQ_DRAFTING = Symbol('FAQ_DRAFTING');

/** The help requests shown behind one question. */
const REQUESTS_SHOWN = 50;

const notFound = () => new AppError('FAQ_NOT_FOUND', HttpStatus.NOT_FOUND);

/**
 * The team's side of common questions (M10.1, D119): writing them, and publishing or refusing
 * what AI drafted. Nothing drafted reaches students without this.
 */
@Injectable()
export class FaqService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: FaqRepository,
    private readonly items: OutlineItems,
    private readonly view: HelpView,
    private readonly audit: AuditLogWriter,
    private readonly ledger: AiLedger,
    @Inject(FAQ_DRAFTING) private readonly drafting: boolean,
  ) {}

  async list(query: z.output<typeof faqListSchema>): Promise<FaqPage> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const { rows, total } = await this.repo.list(
        tx,
        { workspaceId, status: query.status, courseId: query.courseId },
        { limit: FAQ_PAGE_SIZE, offset: (query.page - 1) * FAQ_PAGE_SIZE },
      );
      const counts = await this.repo.counts(tx, workspaceId);
      return {
        data: rows.map(toFaq),
        total,
        page: query.page,
        pageSize: FAQ_PAGE_SIZE,
        counts: { DRAFT: counts.get('DRAFT') ?? 0, PUBLISHED: counts.get('PUBLISHED') ?? 0 },
      };
    });
  }

  /** The courses a question may be put on. */
  async courses(): Promise<{ id: string; title: string }[]> {
    return this.database.transaction((tx) => this.items.courses(tx));
  }

  /** Where a question of this course may be put. Assignments get theirs from help requests only. */
  async places(courseId: string): Promise<FaqPlace[]> {
    return this.database.transaction(async (tx) => {
      const found = await this.items.courseItems(tx, courseId);
      if (!found) throw new AppError('COURSE_NOT_FOUND', HttpStatus.NOT_FOUND);
      return found.items.flatMap(({ id, title, kind }) =>
        kind === 'LESSON' || kind === 'EXAM' ? [{ id, title, kind }] : [],
      );
    });
  }

  async create(input: CreateFaq): Promise<Faq> {
    const { workspaceId, userId } = actingMember();
    return this.database.transaction(async (tx) => {
      await this.checkPlace(tx, input.courseId, input.itemId);
      await this.repo.lockWorkspace(tx, workspaceId);
      if ((await this.repo.kept(tx, workspaceId)) >= FAQ_LIMITS.perWorkspace) {
        throw new AppError('FAQ_LIMIT', HttpStatus.CONFLICT, {
          extensions: { limit: FAQ_LIMITS.perWorkspace },
        });
      }
      const id = await this.repo.insert(tx, {
        workspaceId,
        courseId: input.courseId,
        lessonId: input.itemId,
        status: input.publish ? 'PUBLISHED' : 'DRAFT',
        question: input.question,
        answer: input.answer,
        updatedByUserId: userId,
      });
      await this.record(tx, input.publish ? 'publish' : 'save', id, input.question);
      return this.one(tx, workspaceId, id);
    });
  }

  /** New words, another place in its course, and publishing or taking back. */
  async update(id: string, input: UpdateFaq): Promise<Faq> {
    const { workspaceId, userId } = actingMember();
    return this.database.transaction(async (tx) => {
      const row = await this.repo.lock(tx, workspaceId, id);
      if (!row) throw notFound();
      if (row.version !== input.version) {
        throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT);
      }
      if (input.itemId !== row.lessonId) await this.checkPlace(tx, row.courseId, input.itemId);
      const status = input.publish ? 'PUBLISHED' : 'DRAFT';
      await this.repo.update(tx, row, {
        lessonId: input.itemId,
        status,
        question: input.question,
        answer: input.answer,
        gap: input.answer ? null : row.gap,
        updatedByUserId: userId,
      });
      const action =
        status === row.status ? 'save' : status === 'PUBLISHED' ? 'publish' : 'unpublish';
      await this.record(tx, action, id, input.question);
      return this.one(tx, workspaceId, id);
    });
  }

  /**
   * Takes a question away. One drafted by AI is kept as refused, out of sight, so that the same
   * question is not drafted again.
   */
  async remove(id: string): Promise<void> {
    const { workspaceId, userId } = actingMember();
    await this.database.transaction(async (tx) => {
      const row = await this.repo.lock(tx, workspaceId, id);
      if (!row) throw notFound();
      if (row.byAi) {
        await this.repo.update(tx, row, { status: 'DISMISSED', updatedByUserId: userId });
      } else {
        await this.repo.remove(tx, id);
      }
      await this.record(tx, 'delete', id, row.question);
    });
  }

  /** The help requests a draft came from. */
  async requests(id: string): Promise<FaqRequests> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      if (!(await this.repo.view(tx, workspaceId, id))) throw notFound();
      const rows = await this.repo.requests(tx, workspaceId, id, REQUESTS_SHOWN);
      return this.view.summaries(tx, rows, true);
    });
  }

  async ai(): Promise<FaqAi> {
    const { workspaceId } = actingMember();
    if (!this.drafting) return { available: false, enabled: false, waiting: 0, last: null };
    return this.database.transaction((tx) => this.aiState(tx, workspaceId));
  }

  /** The owner alone decides whether students' words go to an AI provider. */
  async setAi(enabled: boolean): Promise<FaqAi> {
    const { workspaceId, userId, permissions } = actingMember();
    if (!permissions.includes('ownership.transfer')) {
      throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN);
    }
    if (enabled && !this.drafting) throw new AppError('AI_UNAVAILABLE', HttpStatus.CONFLICT);
    return this.database.transaction(async (tx) => {
      if ((await this.ledger.isOn(tx, workspaceId, 'FAQ')) !== enabled) {
        await this.ledger.turn(tx, workspaceId, 'FAQ', enabled, userId);
        await this.audit.record(tx, {
          action: enabled ? 'support.faq.ai_on' : 'support.faq.ai_off',
          entityType: 'workspace',
          entityId: workspaceId,
        });
      }
      return this.aiState(tx, workspaceId);
    });
  }

  private async aiState(tx: Tx, workspaceId: string): Promise<FaqAi> {
    const last = await this.repo.lastRun(tx, workspaceId);
    const states = { SENDING: 'RUNNING', SENT: 'RUNNING', DONE: 'DONE', FAILED: 'FAILED' } as const;
    return {
      available: this.drafting,
      enabled: await this.ledger.isOn(tx, workspaceId, 'FAQ'),
      waiting: await this.repo.unread(tx, workspaceId, readSince(new Date())),
      last: last
        ? {
            state: states[last.state],
            at: (last.finishedAt ?? last.createdAt).toISOString(),
            requests: last.ticketIds.length,
            drafts: last.results,
          }
        : null,
    };
  }

  private async checkPlace(tx: Tx, courseId: string, itemId: string | null): Promise<void> {
    const found = await this.items.courseItems(tx, courseId);
    if (!found) throw new AppError('COURSE_NOT_FOUND', HttpStatus.NOT_FOUND);
    if (itemId && !found.items.some((i) => i.id === itemId && i.kind !== 'LIVE')) {
      throw new AppError('LESSON_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
  }

  private async one(tx: Tx, workspaceId: string, id: string): Promise<Faq> {
    return toFaq((await this.repo.view(tx, workspaceId, id))!);
  }

  private record(tx: Tx, action: string, entityId: string, question: string): Promise<void> {
    return this.audit.record(tx, {
      action: `support.faq.${action}`,
      entityType: 'faq',
      entityId,
      after: { question },
    });
  }
}

function toFaq({ faq, course, item, requests }: FaqView): Faq {
  return {
    id: faq.id,
    version: faq.version,
    status: faq.status,
    question: faq.question,
    answer: faq.answer,
    course: { id: faq.courseId, title: course },
    item: item && faq.lessonId ? { id: faq.lessonId, ...item } : null,
    byAi: faq.byAi,
    gap: faq.gap,
    requests,
    updatedAt: faq.updatedAt.toISOString(),
  };
}
