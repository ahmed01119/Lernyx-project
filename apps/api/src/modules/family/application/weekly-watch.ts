import { Injectable } from '@nestjs/common';
import { cairoToday, lastFullWeek } from '@edu/shared';
import { DatabaseService } from '../../../database/database.service.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { FamilyRepository } from '../infrastructure/family.repository.js';

/** Links handled in one transaction. */
const BATCH = 200;
/** Enough of a child's holdings, newest first, to find one that is current. */
const HOLDINGS_MAX = 500;

/**
 * Run by the worker on Saturday mornings (M6.2, D103): tells each parent that the week of each
 * child who holds something now is ready. Once per child and week, so a second run is harmless.
 */
@Injectable()
export class WeeklyWatch {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: FamilyRepository,
    private readonly holdings: AccessLookup,
    private readonly accounts: AccountDirectory,
    private readonly notifier: Notifier,
  ) {}

  /** Returns how many summaries were due, told before or not. */
  async run(now = new Date()): Promise<number> {
    const week = lastFullWeek(cairoToday(now));
    let due = 0;
    let after: string | undefined;
    for (;;) {
      const last = await this.database.transaction(
        async (tx) => {
          const links = await this.repo.liveAfter(tx, after, BATCH);
          const names = await this.accounts.findMany(
            tx,
            links.map((l) => l.studentUserId),
          );
          for (const l of links) {
            const child = names.get(l.studentUserId);
            const held = await this.holdings.everythingOf(tx, l.studentUserId, HOLDINGS_MAX);
            if (!child || !held.some((h) => h.current)) continue;
            await this.notifier.notify(tx, [l.guardianUserId], null, {
              kind: 'FAMILY_WEEK',
              params: { name: child.fullName },
              link: `/family/${l.studentUserId}/week/${week}`,
              dedupeKey: `family-week:${l.studentUserId}:${week}`,
            });
            due++;
          }
          return links.length === BATCH ? links.at(-1)!.id : undefined;
        },
        { platformAdmin: true },
      );
      if (!last) return due;
      after = last;
    }
  }
}
