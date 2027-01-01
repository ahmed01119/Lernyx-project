import { Inject, Injectable, Logger } from '@nestjs/common';
import { LIVE_LIMITS } from '@edu/shared';
import { DatabaseService, setWorkspaceScope } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { lookAtEach } from '../../live/application/live-watch.js';
import { LIVE_ROOMS, type LiveRooms, roomOf } from '../../live/application/live-rooms.port.js';
import { closesAt } from '../../live/domain/live-close.js';
import { Notifier } from '../../notifications/application/notifier.js';
import type { GroupSessionRow } from '../infrastructure/centers.schema.js';
import { GroupClassRepository } from '../infrastructure/group-class.repository.js';
import { groupNotice } from './group-notice.js';
import { noteRoom } from './group-register.js';

/** Sessions looked at per run; far more than run at once. */
const PER_RUN = 500;

/**
 * Run by the worker every minute (M7.4), for center groups as `LiveWatch` is for courses: reminds
 * students of an online session about to start, notes who is in each open room, and ends sessions
 * left open.
 */
@Injectable()
export class GroupClassWatch {
  private readonly logger = new Logger(GroupClassWatch.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: GroupClassRepository,
    private readonly notifier: Notifier,
    private readonly audit: AuditLogWriter,
    @Inject(LIVE_ROOMS) private readonly rooms: LiveRooms,
  ) {}

  /** Sessions reminded of and sessions ended. */
  async run(now = new Date()): Promise<number> {
    // Without a meeting server nobody can join, so nobody is called.
    if (!this.rooms.ready) return 0;
    return (await this.remind(now)) + (await this.look(now));
  }

  private remind(now: Date): Promise<number> {
    const until = new Date(now.getTime() + LIVE_LIMITS.remindMinutes * 60_000);
    return this.database.transaction(
      async (tx) => {
        const due = await this.repo.toRemind(tx, now, until, PER_RUN);
        const students = await this.repo.accountsIn(tx, [...new Set(due.map((d) => d.group.id))]);
        for (const { session, group, center } of due) {
          await this.notifier.notify(
            tx,
            students.get(group.id) ?? [],
            session.workspaceId,
            groupNotice('LIVE_SOON', group, center),
          );
          await this.repo.mark(tx, session.id, { remindedAt: now });
        }
        return due.length;
      },
      { platformAdmin: true },
    );
  }

  private async look(now: Date): Promise<number> {
    const open = await this.database.transaction((tx) => this.repo.open(tx, PER_RUN), {
      platformAdmin: true,
    });
    return lookAtEach(
      open,
      (session) => this.lookAt(session, now),
      (session, error) =>
        this.logger.warn(`Could not look at group session ${session.id}: ${String(error)}`),
    );
  }

  /** Notes who is in the room; true when the session was left open and is now ended. */
  private async lookAt(seen: GroupSessionRow, now: Date): Promise<boolean> {
    const people = await this.rooms.people(roomOf(seen.id));
    const ended = await this.database.transaction(
      async (tx) => {
        await setWorkspaceScope(tx, seen.workspaceId);
        const session = (await this.repo.find(tx, seen.id, true))?.session;
        // Ended, or opened again, since the list was read.
        if (
          !session?.liveOpenedAt ||
          session.liveEndedAt ||
          +session.liveOpenedAt !== +seen.liveOpenedAt!
        ) {
          return false;
        }
        await noteRoom(tx, this.repo, session, people, now);
        const hostSeenAt = people.some((p) => p.host) ? now : session.hostSeenAt;
        const endedAt = closesAt({ openedAt: session.liveOpenedAt, hostSeenAt }, now);
        if (!endedAt) return false;
        await this.repo.mark(tx, session.id, { liveEndedAt: endedAt });
        await this.audit.record(tx, {
          action: 'centers.session.end',
          entityType: 'group_session',
          entityId: session.id,
          after: { byItself: true },
        });
        return true;
      },
      { platformAdmin: true },
    );
    if (ended) await this.rooms.close(roomOf(seen.id));
    return ended;
  }
}
