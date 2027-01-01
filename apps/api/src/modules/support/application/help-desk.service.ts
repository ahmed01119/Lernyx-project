import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type FileLink,
  HELP_PAGE_SIZE,
  type helpQueueSchema,
  type HelpQueuePage,
  type HelpRequestDetail,
  type HelpRequestSummary,
  type HelpTeamMember,
  type HelpUpdates,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { actingMember, type ActingMember } from '../../workspaces/application/acting-member.js';
import { WorkspaceTeam } from '../../workspaces/application/workspace-team.js';
import { readHelpPicture, statusAfter } from '../domain/help.js';
import { HelpPictureStore } from '../infrastructure/help-picture.store.js';
import type { TicketRow } from '../infrastructure/support.schema.js';
import { TicketRepository } from '../infrastructure/ticket.repository.js';
import { HelpView } from './help-view.js';

type HelpQueue = z.output<typeof helpQueueSchema>;

/** The student's past requests shown beside one. */
const OTHERS_LIMIT = 20;

const REPLIES: RateLimit = { name: 'help-reply', limit: 60, windowSeconds: 600 };

/**
 * The team's side of help requests (M4.3): the queue, answering with words and one picture, and
 * closing. Runs in the workspace route's scope, so only this teacher's requests are seen.
 */
@Injectable()
export class HelpDeskService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: TicketRepository,
    private readonly pictures: HelpPictureStore,
    private readonly view: HelpView,
    private readonly audit: AuditLogWriter,
    private readonly limiter: RateLimiter,
    private readonly notifier: Notifier,
    private readonly team: WorkspaceTeam,
    private readonly accounts: AccountDirectory,
  ) {}

  async queue(query: HelpQueue): Promise<HelpQueuePage> {
    const { workspaceId, userId } = actingMember();
    return this.database.transaction(async (tx) => {
      const { rows, total } = await this.repo.queue(
        tx,
        { workspaceId, tab: query.status, memberId: userId, courseId: query.courseId },
        { limit: HELP_PAGE_SIZE, offset: (query.page - 1) * HELP_PAGE_SIZE },
      );
      return {
        data: await this.view.summaries(tx, rows, true),
        total,
        page: query.page,
        pageSize: HELP_PAGE_SIZE,
        waiting: await this.repo.waiting(tx, workspaceId),
        mine: await this.repo.held(tx, workspaceId, userId),
      };
    });
  }

  /** Requests waiting for the team, for the menu badge. */
  async waiting(): Promise<number> {
    const { workspaceId } = actingMember();
    return this.database.transaction((tx) => this.repo.waiting(tx, workspaceId));
  }

  /** Courses the requests are about, newest title, for the queue's filter. */
  async courses(): Promise<{ id: string; title: string }[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction((tx) => this.repo.courses(tx, workspaceId));
  }

  async detail(id: string): Promise<HelpRequestDetail> {
    return this.database.transaction(async (tx) =>
      this.view.detail(tx, await this.found(tx, id), true),
    );
  }

  /** What changed since the member's copy, asked every few seconds while it is open. */
  async updates(id: string, after: { messages: number; events: number }): Promise<HelpUpdates> {
    return this.database.transaction(async (tx) =>
      this.view.updates(tx, await this.found(tx, id), after, true),
    );
  }

  /** The student's other requests with this teacher, newest first (M4.3b-2). */
  async others(id: string): Promise<HelpRequestSummary[]> {
    return this.database.transaction(async (tx) => {
      const row = await this.found(tx, id);
      return this.view.summaries(tx, await this.repo.othersOf(tx, row, OTHERS_LIMIT), true);
    });
  }

  /** A student's requests with this teacher, for the student's page (M4.4b). */
  async ofStudent(studentId: string): Promise<HelpRequestSummary[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) =>
      this.view.summaries(
        tx,
        await this.repo.byStudent(tx, workspaceId, studentId, OTHERS_LIMIT),
        true,
      ),
    );
  }

  /** Members who can answer requests, the teacher first: whom a request can be given to. */
  async members(): Promise<HelpTeamMember[]> {
    return this.database.transaction(async (tx) => {
      const holders = await this.team.holders(tx, 'support.ticket.reply');
      const names = await this.accounts.findMany(
        tx,
        holders.map((m) => m.userId),
      );
      return holders.map((m) => ({
        id: m.userId,
        name: names.get(m.userId)?.fullName ?? '',
        isOwner: m.isOwner,
      }));
    });
  }

  /**
   * The member takes the request. Taking it from another member needs `support.ticket.assign`;
   * taking a free one only the right to answer.
   */
  async claim(id: string): Promise<HelpRequestDetail> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      const row = this.open(await this.locked(tx, id));
      if (row.assigneeUserId === member.userId) return this.view.detail(tx, row, true);
      if (row.assigneeUserId && !member.permissions.includes('support.ticket.assign')) {
        throw new AppError('HELP_TAKEN', HttpStatus.CONFLICT);
      }
      return this.view.detail(tx, await this.give(tx, row, member, member.userId), true);
    });
  }

  /** Gives the request to a member who can answer, or takes it back (`null`). */
  async assign(id: string, userId: string | null): Promise<HelpRequestDetail> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      const row = this.open(await this.locked(tx, id));
      if (row.assigneeUserId === userId) return this.view.detail(tx, row, true);
      if (userId) {
        const holders = await this.team.holders(tx, 'support.ticket.reply');
        if (!holders.some((m) => m.userId === userId)) {
          throw new AppError('HELP_ASSIGNEE_INVALID', HttpStatus.UNPROCESSABLE_ENTITY);
        }
      }
      const updated = await this.give(tx, row, member, userId);
      if (userId && userId !== member.userId) {
        await this.notifier.notify(tx, [userId], row.workspaceId, {
          kind: 'HELP_ASSIGNED',
          params: { title: row.about!.title },
          link: `/w/{slug}/help/${row.id}`,
        });
      }
      return this.view.detail(tx, updated, true);
    });
  }

  /**
   * Hands the request over to the teacher, with an optional note only the team reads. The student
   * sees that it went to the teacher, not who sent it.
   */
  async escalate(id: string, note?: string): Promise<HelpRequestDetail> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      const row = this.open(await this.locked(tx, id));
      const owner = (await this.team.holders(tx, 'support.ticket.reply')).find((m) => m.isOwner);
      if (!owner || owner.userId === member.userId) {
        throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN);
      }
      if (row.escalatedAt && row.assigneeUserId === owner.userId) {
        return this.view.detail(tx, row, true);
      }
      const now = new Date();
      const updated = await this.repo.update(tx, row.id, {
        assigneeUserId: owner.userId,
        assignedAt: now,
        escalatedAt: now,
        version: row.version + 1,
      });
      await this.repo.addEvent(tx, {
        workspaceId: row.workspaceId,
        ticketId: row.id,
        studentUserId: row.studentUserId,
        kind: 'ESCALATED',
        actorUserId: member.userId,
        targetUserId: owner.userId,
        forStudent: true,
      });
      if (note) await this.addNote(tx, row, member.userId, note);
      await this.audit.record(tx, {
        action: 'support.ticket.escalate',
        entityType: 'ticket',
        entityId: row.id,
        before: { assignee: row.assigneeUserId },
        after: { assignee: owner.userId },
      });
      await this.notifier.notify(tx, [owner.userId], row.workspaceId, {
        kind: 'HELP_ESCALATED',
        params: { title: row.about!.title },
        link: `/w/{slug}/help/${row.id}`,
      });
      return this.view.detail(tx, updated, true);
    });
  }

  /** A note for the team only; it changes neither the status nor whose turn it is. */
  async note(id: string, body: string): Promise<HelpRequestDetail> {
    const member = actingMember();
    await this.limiter.hit(REPLIES, member.userId);
    return this.database.transaction(async (tx) => {
      const row = await this.locked(tx, id);
      await this.addNote(tx, row, member.userId, body);
      return this.view.detail(tx, row, true);
    });
  }

  /** `fromDraft`: it began as a draft written with AI (M10.3b); the activity log says so. */
  async reply(
    id: string,
    body: string,
    upload?: Uint8Array,
    fromDraft = false,
  ): Promise<HelpRequestDetail> {
    const member = actingMember();
    await this.limiter.hit(REPLIES, member.userId);
    const picture = upload ? await readHelpPicture(upload) : undefined;
    if (picture === null)
      throw new AppError('HELP_PICTURE_INVALID', HttpStatus.UNPROCESSABLE_ENTITY);
    let written: string | undefined;
    try {
      return await this.database.transaction(async (tx) => {
        const row = await this.locked(tx, id);
        const status = statusAfter(row.status, true);
        if (!status) throw new AppError('HELP_CLOSED', HttpStatus.CONFLICT);
        if (picture)
          written = await this.pictures.write(tx, row.workspaceId, member.userId, picture);
        await this.repo.addMessage(tx, {
          workspaceId: row.workspaceId,
          ticketId: row.id,
          studentUserId: row.studentUserId,
          authorUserId: member.userId,
          fromTeam: true,
          body,
          pictureRef: written ?? null,
          pictureBytes: picture?.length ?? null,
        });
        const now = new Date();
        // The first to answer a free request takes it.
        const takes = !row.assigneeUserId;
        const updated = await this.repo.update(tx, row.id, {
          status,
          messageCount: row.messageCount + 1,
          lastAt: now,
          answeredAt: now,
          ...(takes ? { assigneeUserId: member.userId, assignedAt: now } : {}),
          version: row.version + 1,
        });
        if (takes) await this.event(tx, row, 'CLAIMED', member.userId, member.userId);
        await this.audit.record(tx, {
          action: fromDraft ? 'support.ticket.reply_draft' : 'support.ticket.reply',
          entityType: 'ticket',
          entityId: row.id,
        });
        await this.notifier.notify(tx, [row.studentUserId], row.workspaceId, {
          kind: 'HELP_REPLIED',
          params: { title: row.about!.title },
          link: `/learn/help/${row.id}`,
          groupKey: `help:${row.id}`,
        });
        return this.view.detail(tx, updated, true);
      });
    } catch (error) {
      if (written) await this.pictures.remove([written]);
      throw error;
    }
  }

  async close(id: string): Promise<HelpRequestDetail> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      const row = await this.locked(tx, id);
      if (row.status === 'CLOSED') return this.view.detail(tx, row, true);
      const updated = await this.repo.update(tx, row.id, {
        status: 'CLOSED',
        closedAt: new Date(),
        closedByUserId: member.userId,
        version: row.version + 1,
      });
      await this.event(tx, row, 'CLOSED', member.userId, null);
      await this.audit.record(tx, {
        action: 'support.ticket.close',
        entityType: 'ticket',
        entityId: row.id,
        before: { status: row.status },
      });
      return this.view.detail(tx, updated, true);
    });
  }

  async picture(id: string, messageId: string): Promise<FileLink> {
    return this.database.transaction(async (tx) => {
      await this.found(tx, id);
      const message = await this.repo.message(tx, messageId);
      if (!message || message.ticketId !== id || !message.pictureRef) {
        throw new AppError('HELP_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      return { url: await this.pictures.url(message.pictureRef, message.pictureBytes ?? 0) };
    });
  }

  /** Sets who holds the request, with its history line and audit entry. */
  private async give(
    tx: Tx,
    row: TicketRow,
    member: ActingMember,
    userId: string | null,
  ): Promise<TicketRow> {
    const updated = await this.repo.update(tx, row.id, {
      assigneeUserId: userId,
      assignedAt: userId ? new Date() : null,
      version: row.version + 1,
    });
    const kind = !userId ? 'UNASSIGNED' : userId === member.userId ? 'CLAIMED' : 'ASSIGNED';
    await this.event(tx, row, kind, member.userId, userId);
    await this.audit.record(tx, {
      action: 'support.ticket.assign',
      entityType: 'ticket',
      entityId: row.id,
      before: { assignee: row.assigneeUserId },
      after: { assignee: userId },
    });
    return updated;
  }

  private event(
    tx: Tx,
    row: TicketRow,
    kind: 'CLAIMED' | 'ASSIGNED' | 'UNASSIGNED' | 'CLOSED',
    actorUserId: string,
    targetUserId: string | null,
  ): Promise<void> {
    return this.repo.addEvent(tx, {
      workspaceId: row.workspaceId,
      ticketId: row.id,
      studentUserId: row.studentUserId,
      kind,
      actorUserId,
      targetUserId,
    });
  }

  private async addNote(tx: Tx, row: TicketRow, authorUserId: string, body: string): Promise<void> {
    await this.repo.addMessage(tx, {
      workspaceId: row.workspaceId,
      ticketId: row.id,
      studentUserId: row.studentUserId,
      authorUserId,
      fromTeam: true,
      internal: true,
      body,
    });
  }

  /** Taking and handing over are for open requests. */
  private open(row: TicketRow): TicketRow {
    if (row.status === 'CLOSED') throw new AppError('HELP_CLOSED', HttpStatus.CONFLICT);
    return row;
  }

  private async found(tx: Tx, id: string): Promise<TicketRow> {
    return this.ofThisTeam(await this.repo.find(tx, id));
  }

  private async locked(tx: Tx, id: string): Promise<TicketRow> {
    return this.ofThisTeam(await this.repo.lock(tx, id));
  }

  /** A member who is also a student elsewhere reads their own requests too: not here. */
  private ofThisTeam(row: TicketRow | undefined): TicketRow {
    if (row?.type !== 'HELP' || row.workspaceId !== actingMember().workspaceId) {
      throw new AppError('HELP_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    return row;
  }
}
