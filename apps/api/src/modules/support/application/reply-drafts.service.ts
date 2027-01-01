import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  type ErrorCode,
  REPLY_DRAFT_LIMITS,
  type ReplyDraft,
  type ReplyDraftsState,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { settle } from '../../ai/application/ai-cost.js';
import { AiLedger, type AiRefusal } from '../../ai/application/ai-ledger.js';
import { hidePeople } from '../../ai/domain/hide-people.js';
import { StudentWork } from '../../assessment/application/student-work.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { WorkspaceTeam } from '../../workspaces/application/workspace-team.js';
import { isOpenPlace } from '../domain/faq.js';
import { fitting, latestTalk, readReply } from '../domain/reply-draft.js';
import { FaqRepository } from '../infrastructure/faq.repository.js';
import { SavedReplyRepository } from '../infrastructure/saved-reply.repository.js';
import type { TicketRow } from '../infrastructure/support.schema.js';
import { TicketRepository } from '../infrastructure/ticket.repository.js';
import { REPLY_WRITER, type ReplyBrief, type ReplyWriter } from './reply-writer.port.js';

const REFUSED: Record<AiRefusal, ErrorCode> = {
  BUDGET: 'AI_LIMIT',
  MONTH: 'REPLY_DRAFTS_LIMIT',
  OPEN: 'REPLY_DRAFT_RUNNING',
};

/**
 * Answers to help requests drafted with AI (M10.3b, D121). A draft goes back to whoever asked and
 * is kept nowhere: what they send is a reply like any other. The controller checks
 * `support.ticket.reply`.
 */
@Injectable()
export class ReplyDraftsService {
  private readonly logger = new Logger(ReplyDraftsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly tickets: TicketRepository,
    private readonly faqs: FaqRepository,
    private readonly saved: SavedReplyRepository,
    private readonly work: StudentWork,
    private readonly items: OutlineItems,
    private readonly accounts: AccountDirectory,
    private readonly team: WorkspaceTeam,
    private readonly ledger: AiLedger,
    private readonly audit: AuditLogWriter,
    @Inject(REPLY_WRITER) private readonly writer: ReplyWriter | null,
  ) {}

  async state(): Promise<ReplyDraftsState> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => ({
      available: !!this.writer,
      enabled: !!this.writer && (await this.ledger.isOn(tx, workspaceId, 'REPLIES')),
      left: await this.left(tx, workspaceId),
    }));
  }

  async write(ticketId: string): Promise<ReplyDraft> {
    const { workspaceId } = actingMember();
    const { writer } = this;
    if (!writer) throw refused('AI_UNAVAILABLE');
    const { brief, row } = await this.database.transaction(async (tx) => {
      const row = await this.waiting(tx, ticketId);
      if (!(await this.ledger.isOn(tx, workspaceId, 'REPLIES'))) throw refused('AI_UNAVAILABLE');
      const { kind, lessonId } = row.about!;
      if (kind !== 'LESSON' && !(await this.work.answersShow(tx, row.studentUserId, lessonId))) {
        throw refused('REPLY_DRAFT_EXAM');
      }
      return { row, brief: await this.brief(tx, row) };
    });

    const run = await this.ledger.reserve({
      workspaceId,
      feature: 'REPLIES',
      subject: ticketId,
      model: writer.model,
      costMicros: writer.ceiling(brief),
      perMonth: REPLY_DRAFT_LIMITS.perMonth,
    });
    if ('refused' in run) {
      throw refused(REFUSED[run.refused], { limit: REPLY_DRAFT_LIMITS.perMonth });
    }

    const { answer, usage, ...result } = await settle(writer.write(brief));
    const body = answer && readReply(answer.reply, teamWrote(brief));
    const error = result.error ?? (body ? null : 'wrong_length');
    // The cost is kept whatever came back.
    const left = await this.database.transaction(async (tx) => {
      await this.ledger.update(tx, run.id, {
        state: error ? 'FAILED' : 'DONE',
        ...usage,
        results: error ? 0 : 1,
        error,
        finishedAt: new Date(),
      });
      return this.left(tx, workspaceId);
    });
    if (!answer || !body) {
      this.logger.warn(`Drafting a reply failed (${run.id}): ${error}`);
      throw new AppError('REPLY_DRAFT_FAILED', HttpStatus.BAD_GATEWAY);
    }
    return {
      body,
      ownKnowledge: answer.ownKnowledge,
      unseenPicture: brief.picture,
      unseenQuestion: row.about!.kind === 'QUESTION',
      left,
    };
  }

  /** The owner alone decides whether students' words go to an AI provider. */
  async turn(enabled: boolean): Promise<void> {
    const { workspaceId, userId, permissions } = actingMember();
    if (!permissions.includes('ownership.transfer')) {
      throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN);
    }
    if (enabled && !this.writer) throw refused('AI_UNAVAILABLE');
    await this.database.transaction(async (tx) => {
      if ((await this.ledger.isOn(tx, workspaceId, 'REPLIES')) === enabled) return;
      await this.ledger.turn(tx, workspaceId, 'REPLIES', enabled, userId);
      await this.audit.record(tx, {
        action: enabled ? 'support.draft.ai_on' : 'support.draft.ai_off',
        entityType: 'workspace',
        entityId: workspaceId,
      });
    });
  }

  // ---- Helpers ----

  private async left(tx: Tx, workspaceId: string): Promise<number> {
    const used = await this.ledger.usedThisMonth(tx, workspaceId, 'REPLIES');
    return Math.max(0, REPLY_DRAFT_LIMITS.perMonth - used);
  }

  /** A help request of this team that waits for an answer; never a complaint. */
  private async waiting(tx: Tx, id: string): Promise<TicketRow> {
    const row = await this.tickets.find(tx, id);
    if (row?.type !== 'HELP' || row.workspaceId !== actingMember().workspaceId) {
      throw new AppError('HELP_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    if (row.status === 'CLOSED') throw refused('HELP_CLOSED');
    if (row.status !== 'NEW') throw refused('REPLY_DRAFT_ANSWERED');
    return row;
  }

  private async brief(tx: Tx, row: TicketRow): Promise<ReplyBrief> {
    const { workspaceId } = row;
    const about = row.about!;
    const messages = await this.tickets.messages(tx, row.id, 0, false);
    const people = await this.accounts.findMany(tx, [
      ...new Set([
        row.studentUserId,
        ...messages.map((m) => m.authorUserId),
        ...(await this.team.memberIds(tx)),
      ]),
    ]);
    const names = [...people.values()].map((p) => p.fullName);
    const hide = (text: string) => hidePeople(text, names);

    // What it is about may have been deleted since; its title was kept with the request.
    const place = await this.items.courseItems(tx, about.courseId);
    const item = place?.items.find((i) => i.id === about.lessonId);
    // Common questions of other exams may give their answers away.
    const open = (place?.items ?? []).filter(
      (i) => i.id === about.lessonId || isOpenPlace({ kind: i.kind as 'LESSON' }),
    );
    const faqs = await this.faqs.published(
      tx,
      workspaceId,
      about.courseId,
      open.map((i) => i.id),
    );
    const near = (lessonId: string | null) => (lessonId === about.lessonId ? 0 : lessonId ? 2 : 1);
    const questions = fitting(
      faqs.sort((a, b) => near(a.lessonId) - near(b.lessonId)),
      (f) => f.question.length + f.answer.length,
    );
    const taken = questions.reduce((n, f) => n + f.question.length + f.answer.length, 0);
    const saved = fitting(
      await this.saved.list(tx, workspaceId),
      (r) => r.title.length + r.body.length,
      Math.max(SAVED_ROOM.least, SAVED_ROOM.most - taken),
    );
    return {
      course: {
        title: hide(about.courseTitle),
        description: hide((place?.course.description ?? '').slice(0, DESCRIPTION_MAX)),
      },
      about: {
        kind: about.kind,
        title: hide(about.title),
        description: hide((item?.description ?? '').slice(0, DESCRIPTION_MAX)),
      },
      talk: latestTalk(messages.map((m) => ({ fromTeam: m.fromTeam, body: hide(m.body) }))),
      picture: messages.some((m) => !m.fromTeam && !!m.pictureRef),
      questions: questions.map((f) => ({ question: hide(f.question), answer: hide(f.answer) })),
      saved: saved.map((r) => ({ title: hide(r.title), body: hide(r.body) })),
    };
  }
}

const DESCRIPTION_MAX = 1000;
/** Letters of saved replies: what common questions leave, and always some. */
const SAVED_ROOM = { least: 4000, most: 12_000 };

/** Where a sum, a time or a date may come from: what the team wrote, never the student. */
const teamWrote = (brief: ReplyBrief): string[] => [
  ...brief.questions.flatMap((q) => [q.question, q.answer]),
  ...brief.saved.flatMap((r) => [r.title, r.body]),
  ...brief.talk.filter((m) => m.fromTeam).map((m) => m.body),
];

const refused = (code: ErrorCode, extensions?: Record<string, unknown>) =>
  new AppError(code, HttpStatus.CONFLICT, extensions && { extensions });
