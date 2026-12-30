import { Inject, Injectable, Logger } from '@nestjs/common';
import { isLessonReleased, LIVE_LIMITS } from '@edu/shared';
import { DatabaseService, setWorkspaceScope } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { closesAt } from '../domain/live-close.js';
import { LiveRepository } from '../infrastructure/live.repository.js';
import type { LiveRow } from '../infrastructure/live.schema.js';
import { LiveRegister } from './live-register.js';
import { RecordingKeeper } from './recording-keeper.js';
import { LIVE_ROOMS, type LiveRooms, roomOf, type RoomPerson } from './live-rooms.port.js';

/**
 * Looks at open rooms, a few at a time, and counts those `look` ended. One room's trouble does not
 * hold up the others; it is looked at again in a minute.
 */
export async function lookAtEach<T>(
  open: T[],
  look: (one: T) => Promise<boolean>,
  failed: (one: T, error: unknown) => void,
): Promise<number> {
  let ended = 0;
  for (let i = 0; i < open.length; i += AT_ONCE) {
    const done = await Promise.all(
      open.slice(i, i + AT_ONCE).map((one) =>
        look(one).catch((error: unknown) => {
          failed(one, error);
          return false;
        }),
      ),
    );
    ended += done.filter(Boolean).length;
  }
  return ended;
}

/** Classes looked at per run; far more than run at once. */
const PER_RUN = 500;
/** Rooms asked at the same time. */
const AT_ONCE = 10;

/**
 * Run by the worker every minute (M7.2): reminds students of a class about to start, notes who is
 * in each open room, ends classes their teacher left open, and looks after recordings (M7.3). Looking at the rooms instead of
 * waiting for the meeting server's messages needs no address open to it, and a missed look costs
 * a minute, not a visit.
 */
@Injectable()
export class LiveWatch {
  private readonly logger = new Logger(LiveWatch.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: LiveRepository,
    private readonly register: LiveRegister,
    private readonly access: AccessLookup,
    private readonly notifier: Notifier,
    private readonly audit: AuditLogWriter,
    private readonly recordings: RecordingKeeper,
    @Inject(LIVE_ROOMS) private readonly rooms: LiveRooms,
  ) {}

  /** Classes reminded of, classes ended and recordings finished. */
  async run(now = new Date()): Promise<number> {
    return (await this.remind(now)) + (await this.look(now)) + (await this.recordings.sweep(now));
  }

  private remind(now: Date): Promise<number> {
    const until = new Date(now.getTime() + LIVE_LIMITS.remindMinutes * 60_000);
    return this.database.transaction(
      async (tx) => {
        const due = (await this.repo.toRemind(tx, now, until, PER_RUN)).filter((c) =>
          isLessonReleased(c, c, now),
        );
        const holders = await this.access.courseHolders(tx, [
          ...new Set(due.map((c) => c.courseId)),
        ]);
        for (const c of due) {
          const id = c.live.lessonId;
          await this.notifier.notify(tx, holders.get(c.courseId) ?? [], c.live.workspaceId, {
            kind: 'LIVE_SOON',
            params: { title: c.title, course: c.courseTitle },
            link: `/t/{slug}/c/${c.courseId}/live/${id}`,
          });
          await this.repo.update(tx, id, { remindedAt: now });
        }
        return due.length;
      },
      { platformAdmin: true },
    );
  }

  private async look(now: Date): Promise<number> {
    if (!this.rooms.ready) return 0;
    const open = await this.database.transaction((tx) => this.repo.open(tx, PER_RUN), {
      platformAdmin: true,
    });
    return lookAtEach(
      open,
      (live) => this.lookAt(live, now),
      (live, error) =>
        this.logger.warn(`Could not look at class ${live.lessonId}: ${String(error)}`),
    );
  }

  /** Notes who is in the room; true when the class was left open and is now ended. */
  private async lookAt(seen: LiveRow, now: Date): Promise<boolean> {
    const id = seen.lessonId;
    const people: RoomPerson[] = await this.rooms.people(roomOf(id));
    const ended = await this.database.transaction(
      async (tx) => {
        await setWorkspaceScope(tx, seen.workspaceId);
        const live = await this.repo.lock(tx, id);
        // Ended, or opened again, since the list was read.
        if (!live?.openedAt || live.endedAt || +live.openedAt !== +seen.openedAt!) return false;
        await this.register.note(tx, live, people, now);
        const hostSeenAt = people.some((p) => p.host) ? now : live.hostSeenAt;
        const endedAt = closesAt({ openedAt: live.openedAt, hostSeenAt }, now);
        if (!endedAt) return false;
        await this.repo.update(tx, id, { endedAt, version: live.version + 1 });
        await this.audit.record(tx, {
          action: 'live.class.end',
          entityType: 'live_class',
          entityId: id,
          after: { byItself: true },
        });
        return true;
      },
      { platformAdmin: true },
    );
    if (ended) await this.rooms.close(roomOf(id));
    return ended;
  }
}
