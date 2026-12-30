import { Injectable } from '@nestjs/common';
import type { Tx } from '../../../database/database.service.js';
import { LiveRepository } from '../infrastructure/live.repository.js';
import type { LiveRow } from '../infrastructure/live.schema.js';
import { isStudentSeat, type RoomPerson } from './live-rooms.port.js';

/** A class's register (M7.2): notes the students in its room, and that a host was there. */
@Injectable()
export class LiveRegister {
  constructor(private readonly repo: LiveRepository) {}

  async note(tx: Tx, live: LiveRow, people: RoomPerson[], now: Date): Promise<void> {
    await this.repo.seen(
      tx,
      people.filter(isStudentSeat).map((p) => ({
        lessonId: live.lessonId,
        session: p.session,
        workspaceId: live.workspaceId,
        userId: p.identity,
        // The two clocks may differ a little; a visit never ends before it starts.
        joinedAt: p.joinedAt < now ? p.joinedAt : now,
        lastSeenAt: now,
      })),
    );
    if (people.some((p) => p.host)) await this.repo.update(tx, live.lessonId, { hostSeenAt: now });
  }
}
