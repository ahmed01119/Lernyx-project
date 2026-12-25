import { Injectable } from '@nestjs/common';
import { HELP_LIMITS } from '@edu/shared';
import { DatabaseService } from '../../../database/database.service.js';
import { HelpPictureStore } from '../infrastructure/help-picture.store.js';
import { TicketRepository } from '../infrastructure/ticket.repository.js';

const DAY = 86_400_000;
/** Rows handled per run; the next run takes the rest. */
const BATCH = 500;

/**
 * Run by the worker (M4.3, D92): closes answered requests the student left without a reply for
 * a week, and deletes the pictures of requests closed six months ago (the words stay).
 */
@Injectable()
export class HelpWatch {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: TicketRepository,
    private readonly pictures: HelpPictureStore,
  ) {}

  async run(now = new Date()): Promise<number> {
    // Across workspaces: the worker reads in the platform scope.
    const { closed, refs } = await this.database.transaction(
      async (tx) => {
        const quiet = await this.repo.answeredBefore(
          tx,
          new Date(now.getTime() - HELP_LIMITS.autoCloseDays * DAY),
          BATCH,
        );
        for (const row of quiet) {
          await this.repo.update(tx, row.id, {
            status: 'CLOSED',
            closedAt: now,
            closedByTimer: true,
            version: row.version + 1,
          });
          await this.repo.addEvent(tx, {
            workspaceId: row.workspaceId,
            ticketId: row.id,
            studentUserId: row.studentUserId,
            kind: 'CLOSED',
          });
        }
        const old = await this.repo.closedBefore(
          tx,
          new Date(now.getTime() - HELP_LIMITS.pictureKeepDays * DAY),
          BATCH,
        );
        const refs = await this.repo.dropPictures(
          tx,
          old.map((r) => r.id),
        );
        for (const row of old) await this.repo.update(tx, row.id, { picturesRemovedAt: now });
        return { closed: quiet.length, refs };
      },
      { platformAdmin: true },
    );
    // Bytes go after the commit: a failed transaction keeps both rows and files.
    await this.pictures.remove(refs);
    return closed + refs.length;
  }
}
