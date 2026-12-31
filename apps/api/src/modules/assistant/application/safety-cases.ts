import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  ASSISTANT_PAGE_SIZE,
  type SafetyCase,
  type SafetyCasePage,
  type SafetyCaseSummary,
  type safetyQueueSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { MAIL_SENDER, type MailSender } from '../../../common/mail/mail-sender.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { WorkspaceTeam } from '../../workspaces/application/workspace-team.js';
import { CaseRepository, type CaseRow } from '../infrastructure/case.repository.js';
import { ConversationRepository } from '../infrastructure/conversation.repository.js';
import { toQuestion } from './conversation-view.js';
import { TeamConversationsService } from './team-conversations.service.js';

/**
 * Conversations closed for a student's safety, at Lernova (D123). Everything here is logged for
 * the platform and not for the workspace, whose owner may be the one it is about.
 */
@Injectable()
export class SafetyCases {
  private readonly logger = new Logger(SafetyCases.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: CaseRepository,
    private readonly conversations: ConversationRepository,
    private readonly talks: TeamConversationsService,
    private readonly accounts: AccountDirectory,
    private readonly team: WorkspaceTeam,
    private readonly notifier: Notifier,
    private readonly audit: AuditLogWriter,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * Emails Lernova that there is a case, with no name and no words. Call after commit: the student
   * does not wait for it, and the case is in the admin menu even when it fails.
   */
  tell(conversationId: string): void {
    this.logger.warn(`A conversation was closed for safety (${conversationId})`);
    const to = this.env.SAFETY_EMAIL;
    if (!to) return;
    this.mail
      .send({
        to,
        subject: 'حالة جديدة تحتاج إلى قراءة',
        text: `أغلق مساعد الطالب محادثة لأنها قد تدل على خطر. اقرأها الآن من لوحة الإدارة:\n${this.env.APP_URL}/admin/safety/${conversationId}`,
      })
      .catch((e: unknown) =>
        this.logger.error(`The email about case ${conversationId} was not sent`, e),
      );
  }

  /** The owner alone, with none of the student's words. Runs in the workspace's scope. */
  async tellOwner(tx: Tx, workspaceId: string, conversationId: string): Promise<void> {
    const owners = (await this.team.holders(tx, 'ownership.transfer')).filter((m) => m.isOwner);
    await this.notifier.notify(
      tx,
      owners.map((m) => m.userId),
      workspaceId,
      { kind: 'ASSISTANT_CONCERN', link: `/w/{slug}/help/assistant/${conversationId}` },
    );
  }

  // ---- The Super Admin ----

  list(query: z.output<typeof safetyQueueSchema>): Promise<SafetyCasePage> {
    return this.database.transaction(async (tx) => {
      const { rows, total } = await this.repo.list(tx, query.tab, {
        limit: ASSISTANT_PAGE_SIZE,
        offset: (query.page - 1) * ASSISTANT_PAGE_SIZE,
      });
      return {
        data: await this.summaries(tx, rows),
        total,
        page: query.page,
        pageSize: ASSISTANT_PAGE_SIZE,
      };
    });
  }

  waiting(): Promise<number> {
    return this.database.transaction((tx) => this.repo.count(tx, 'NEW'));
  }

  open(id: string): Promise<SafetyCase> {
    return this.database.transaction(async (tx) => {
      const opened = await this.detail(tx, id);
      await this.record(tx, 'assistant.case.open', opened);
      return opened;
    });
  }

  /** Lets the owner and the team read it from now on. Cannot be undone. */
  show(id: string): Promise<SafetyCase> {
    return this.database.transaction(async (tx) => {
      const changed = await this.repo.show(tx, id);
      const shown = await this.detail(tx, id);
      if (changed) {
        await this.record(tx, 'assistant.case.show', shown);
        // After the log, which would else be the workspace's to read.
        await setWorkspaceScope(tx, shown.workspace.id);
        await this.tellOwner(tx, shown.workspace.id, id);
      }
      return shown;
    });
  }

  handle(id: string, note: string): Promise<SafetyCase> {
    return this.database.transaction(async (tx) => {
      await this.find(tx, id);
      await this.repo.handle(tx, id, note, currentUserId());
      const handled = await this.detail(tx, id);
      await this.record(tx, 'assistant.case.handle', handled);
      return handled;
    });
  }

  private record(tx: Tx, action: string, { id, workspace }: SafetyCase): Promise<void> {
    return this.audit.record(tx, {
      action,
      entityType: 'assistant_conversation',
      entityId: id,
      after: { workspaceId: workspace.id },
    });
  }

  private async find(tx: Tx, id: string): Promise<CaseRow> {
    const row = await this.repo.find(tx, id);
    if (!row) throw new AppError('ASSISTANT_NOT_FOUND', HttpStatus.NOT_FOUND);
    return row;
  }

  private async detail(tx: Tx, id: string): Promise<SafetyCase> {
    const row = await this.find(tx, id);
    const [summary] = await this.summaries(tx, [row]);
    const by = row.handled && (await this.accounts.find(tx, row.handled.handledByUserId));
    return {
      ...summary,
      thread: (await this.conversations.questions(tx, id)).map(toQuestion),
      note: row.handled?.note ?? '',
      handledBy: by?.fullName ?? null,
    };
  }

  private async summaries(tx: Tx, rows: CaseRow[]): Promise<SafetyCaseSummary[]> {
    const talks = await this.talks.summaries(
      tx,
      rows.map((r) => r.conversation),
    );
    return rows.map(({ conversation, workspace, handled }, i) => ({
      ...talks[i],
      concern: conversation.concern!,
      workspace,
      held: conversation.held,
      handledAt: handled?.handledAt.toISOString() ?? null,
    }));
  }
}
