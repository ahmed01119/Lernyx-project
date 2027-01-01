import type { Tx } from '../../../database/database.service.js';
import { isStudentSeat, type RoomPerson } from '../../live/application/live-rooms.port.js';
import type { GroupSessionRow } from '../infrastructure/centers.schema.js';
import type { GroupClassRepository } from '../infrastructure/group-class.repository.js';

/** Notes the students in a session's room, and that a host was there (M7.4). */
export async function noteRoom(
  tx: Tx,
  repo: GroupClassRepository,
  session: GroupSessionRow,
  people: RoomPerson[],
  now: Date,
): Promise<void> {
  await repo.seen(
    tx,
    people.filter(isStudentSeat).map((p) => ({
      sessionId: session.id,
      connection: p.session,
      workspaceId: session.workspaceId,
      userId: p.identity,
      // The two clocks may differ a little; a visit never ends before it starts.
      joinedAt: p.joinedAt < now ? p.joinedAt : now,
      lastSeenAt: now,
    })),
  );
  if (people.some((p) => p.host)) await repo.mark(tx, session.id, { hostSeenAt: now });
}
