import { Injectable } from '@nestjs/common';
import { HELP_LIMITS } from '@edu/shared';
import { DatabaseService } from '../../../database/database.service.js';
import { AlertRules } from '../../learning/application/alert-rules.js';
import { Notifier } from '../../notifications/application/notifier.js';
import type { TicketRow } from '../infrastructure/support.schema.js';
import { HelpPictureStore } from '../infrastructure/help-picture.store.js';
import { TicketRepository } from '../infrastructure/ticket.repository.js';

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** Rows handled per run; the next run takes the rest. */
const BATCH = 500;

/**
 * Run by the worker every hour (M4.3, D92): closes answered requests the student left without a
 * reply for a week, and deletes the pictures of requests closed six months ago (the words stay).
 * Since M4.4a it also tells the team about requests waiting longer than the teacher's rule
 * allows: the member holding one, or everyone who answers when nobody does.
 */
@Injectable()
export class HelpWatch {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: TicketRepository,
    private readonly pictures: HelpPictureStore,
    private readonly rules: AlertRules,
    private readonly notifier: Notifier,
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
    return closed + refs.length + (await this.late(now));
  }

  /** Requests waiting too long: one notice per wait, folded per member while unread. */
  async late(now = new Date()): Promise<number> {
    const { waiting, hours } = await this.database.transaction(
      async (tx) => {
        const waiting = await this.repo.waitingSince(tx, new Date(now.getTime() - HOUR), BATCH);
        const ids = [...new Set(waiting.map((t) => t.workspaceId))];
        return { waiting, hours: await this.rules.helpWaitHours(tx, ids) };
      },
      { platformAdmin: true },
    );
    const byWorkspace = new Map<string, TicketRow[]>();
    for (const t of waiting) {
      byWorkspace.set(t.workspaceId, [...(byWorkspace.get(t.workspaceId) ?? []), t]);
    }
    let told = 0;
    for (const [workspaceId, rows] of byWorkspace) {
      const limit = hours.get(workspaceId);
      // With the rule off, these waits are passed over for good.
      const due =
        limit === undefined
          ? rows
          : rows.filter((t) => t.lastAt.getTime() <= now.getTime() - limit * HOUR);
      if (due.length === 0) continue;
      await this.database.transaction(
        async (tx) => {
          if (limit !== undefined) {
            for (const t of due) {
              const notice = {
                kind: 'HELP_LATE' as const,
                params: { hours: limit, title: t.about!.title },
                link: `/w/{slug}/help/${t.id}`,
                groupKey: 'help-late',
              };
              if (t.assigneeUserId) {
                await this.notifier.notify(tx, [t.assigneeUserId], workspaceId, notice);
              } else {
                await this.notifier.notifyTeam(tx, workspaceId, 'support.ticket.reply', notice);
              }
            }
            told += due.length;
          }
          await this.repo.markLateTold(
            tx,
            due.map((t) => t.id),
          );
        },
        { workspaceId },
      );
    }
    return told;
  }
}
