import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type FileLink,
  HELP_PAGE_SIZE,
  type helpQueueSchema,
  type HelpQueuePage,
  type HelpRequestDetail,
  type HelpUpdates,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { readHelpPicture, statusAfter } from '../domain/help.js';
import { HelpPictureStore } from '../infrastructure/help-picture.store.js';
import type { TicketRow } from '../infrastructure/support.schema.js';
import { TicketRepository } from '../infrastructure/ticket.repository.js';
import { HelpView } from './help-view.js';

type HelpQueue = z.output<typeof helpQueueSchema>;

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
  ) {}

  async queue(query: HelpQueue): Promise<HelpQueuePage> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const { rows, total } = await this.repo.queue(
        tx,
        { workspaceId, status: query.status, courseId: query.courseId },
        { limit: HELP_PAGE_SIZE, offset: (query.page - 1) * HELP_PAGE_SIZE },
      );
      return {
        data: await this.view.summaries(tx, rows, true),
        total,
        page: query.page,
        pageSize: HELP_PAGE_SIZE,
        waiting: await this.repo.waiting(tx, workspaceId),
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
  async updates(id: string, after: number): Promise<HelpUpdates> {
    return this.database.transaction(async (tx) =>
      this.view.updates(tx, await this.found(tx, id), after),
    );
  }

  async reply(id: string, body: string, upload?: Uint8Array): Promise<HelpRequestDetail> {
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
        if (picture) written = await this.pictures.write(row.workspaceId, picture);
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
        const updated = await this.repo.update(tx, row.id, {
          status,
          messageCount: row.messageCount + 1,
          lastAt: now,
          answeredAt: now,
          version: row.version + 1,
        });
        await this.audit.record(tx, {
          action: 'support.ticket.reply',
          entityType: 'ticket',
          entityId: row.id,
        });
        await this.notifier.notify(tx, [row.studentUserId], row.workspaceId, {
          kind: 'HELP_REPLIED',
          params: { title: row.about.title },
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

  private async found(tx: Tx, id: string): Promise<TicketRow> {
    return this.ofThisTeam(await this.repo.find(tx, id));
  }

  private async locked(tx: Tx, id: string): Promise<TicketRow> {
    return this.ofThisTeam(await this.repo.lock(tx, id));
  }

  /** A member who is also a student elsewhere reads their own requests too: not here. */
  private ofThisTeam(row: TicketRow | undefined): TicketRow {
    if (!row || row.workspaceId !== actingMember().workspaceId) {
      throw new AppError('HELP_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    return row;
  }
}
