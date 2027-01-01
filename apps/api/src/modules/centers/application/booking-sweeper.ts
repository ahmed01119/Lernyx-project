import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { BookingRepository } from '../infrastructure/booking.repository.js';
import { GroupRepository } from '../infrastructure/group.repository.js';

/** Requests ended per worker run; the next run takes the rest. */
const SWEEP_BATCH = 500;

/** Run by the worker (M5.5d, D106): booking requests nobody answered in 7 days end. */
@Injectable()
export class BookingSweeper {
  private readonly logger = new Logger(BookingSweeper.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: BookingRepository,
    private readonly groups: GroupRepository,
    private readonly notifier: Notifier,
  ) {}

  /** Ends requests nobody answered in 7 days, each center in its own scope. */
  async sweep(): Promise<number> {
    const due = await this.database.transaction(
      (tx) => this.repo.due(tx, new Date(), SWEEP_BATCH),
      { platformAdmin: true },
    );
    let ended = 0;
    for (const workspaceId of new Set(due.map((d) => d.workspaceId))) {
      try {
        ended += await this.database.transaction(
          async (tx) => {
            let n = 0;
            for (const d of due.filter((x) => x.workspaceId === workspaceId)) {
              if (!(await this.repo.decide(tx, d.id, 'EXPIRED', null))) continue;
              const group = await this.groups.find(tx, workspaceId, d.groupId);
              await this.notifier.notify(tx, [d.userId], workspaceId, {
                kind: 'BOOKING_EXPIRED',
                params: { group: group?.name ?? '' },
                link: '/learn',
                dedupeKey: `booking-answer:${d.id}`,
              });
              n += 1;
            }
            return n;
          },
          { workspaceId },
        );
      } catch (error) {
        this.logger.error(`Ending booking requests of ${workspaceId} failed`, error as Error);
      }
    }
    return ended;
  }
}
