import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ASSISTANT_PAGE_SIZE,
  type assistantQueueSchema,
  type TeamConversation,
  type TeamConversationPage,
  type TeamConversationSummary,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AiLedger } from '../../ai/application/ai-ledger.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import type { AssistantConversationRow } from '../infrastructure/assistant.schema.js';
import { ConversationRepository } from '../infrastructure/conversation.repository.js';
import { toQuestion } from './conversation-view.js';

const PREVIEW = 160;

/** Students' conversations with the assistant as the team reads them (M10.4b, D122 rule 13). */
@Injectable()
export class TeamConversationsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ConversationRepository,
    private readonly accounts: AccountDirectory,
    private readonly ledger: AiLedger,
  ) {}

  /** Latest first. What was kept is still read after the assistant is turned off. */
  list(query: z.output<typeof assistantQueueSchema>): Promise<TeamConversationPage> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const { rows, total } = await this.repo.list(
        tx,
        { workspaceId, tab: query.tab },
        { limit: ASSISTANT_PAGE_SIZE, offset: (query.page - 1) * ASSISTANT_PAGE_SIZE },
      );
      return {
        available: this.ledger.assistantOpen,
        data: await this.summaries(tx, rows),
        total,
        page: query.page,
        pageSize: ASSISTANT_PAGE_SIZE,
      };
    });
  }

  detail(id: string): Promise<TeamConversation> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const row = await this.repo.find(tx, id);
      if (row?.workspaceId !== workspaceId) {
        throw new AppError('ASSISTANT_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      const [summary] = await this.summaries(tx, [row]);
      return { ...summary, thread: (await this.repo.questions(tx, id)).map(toQuestion) };
    });
  }

  private async summaries(
    tx: Tx,
    rows: AssistantConversationRow[],
  ): Promise<TeamConversationSummary[]> {
    const starts = await this.repo.starts(
      tx,
      rows.map((r) => r.id),
    );
    const people = await this.accounts.findMany(
      tx,
      rows.map((r) => r.studentUserId),
    );
    return rows.map((r) => ({
      id: r.id,
      student: { id: r.studentUserId, name: people.get(r.studentUserId)?.fullName ?? '' },
      courseTitle: r.courseTitle,
      lessonTitle: r.lessonTitle,
      preview: (starts.get(r.id)?.body ?? '').slice(0, PREVIEW),
      questions: r.questionCount,
      reported: starts.get(r.id)?.reported ?? 0,
      concern: r.concern,
      lastAt: r.lastAt.toISOString(),
    }));
  }
}
