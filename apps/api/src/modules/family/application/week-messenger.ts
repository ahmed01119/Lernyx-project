import { Inject, Injectable, Logger } from '@nestjs/common';
import { cairoToday, lastFullWeek } from '@edu/shared';
import { DatabaseService } from '../../../database/database.service.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { weekMessage } from '../domain/week-message.js';
import {
  type WeekMessageKey,
  WeekMessageRepository,
} from '../infrastructure/week-message.repository.js';
import { WEEK_SENDER, type WeekSender } from './week-sender.port.js';
import { WeekSummary } from './week-summary.js';

/** Messages in one run: the worker does one job at a time, and others wait meanwhile. */
const PER_RUN = 200;
const AT_ONCE = 5;
/** Enough of a child's holdings, newest first, to find one that is current. */
const HOLDINGS_MAX = 500;

/**
 * Run by the worker on Saturdays and Sundays (M6.3, D107): sends the week of each child on
 * WhatsApp to the parents who asked for it, once per parent, child and week. A message is claimed
 * and saved before it is sent, never inside the transaction. One Meta refused is tried again an
 * hour later, three times in all; one cut off by a crash is not, so nobody gets it twice.
 */
@Injectable()
export class WeekMessenger {
  private readonly logger = new Logger(WeekMessenger.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: WeekMessageRepository,
    private readonly holdings: AccessLookup,
    private readonly accounts: AccountDirectory,
    private readonly summary: WeekSummary,
    @Inject(WEEK_SENDER) private readonly sender: WeekSender,
  ) {}

  /** Returns how many were sent. */
  async run(now = new Date()): Promise<number> {
    if (!this.sender.ready) return 0;
    const week = lastFullWeek(cairoToday(now));
    const due = await this.database.transaction((tx) => this.repo.due(tx, week, PER_RUN), {
      platformAdmin: true,
    });
    let sent = 0;
    for (let i = 0; i < due.length; i += AT_ONCE) {
      const results = await Promise.all(due.slice(i, i + AT_ONCE).map((key) => this.one(key)));
      sent += results.filter((r) => r === 'SENT').length;
      // Meta is down or refuses everything: the others keep their tries for the next run.
      if (results.length > 0 && results.every((r) => r === 'FAILED')) break;
    }
    return sent;
  }

  private async one(key: WeekMessageKey): Promise<'SENT' | 'FAILED' | 'SKIPPED'> {
    const people = await this.claim(key);
    if (!people) return 'SKIPPED';
    let status: 'SENT' | 'FAILED' = 'SENT';
    try {
      const week = await this.summary.of(key.studentUserId, key.week);
      await this.sender.send({
        to: people.phone,
        locale: people.locale,
        values: weekMessage(people.child, key.week, week, people.locale),
        page: `${key.studentUserId}/week/${key.week}`,
      });
    } catch (e) {
      status = 'FAILED';
      this.logger.warn(`Weekly summary not sent: ${e instanceof Error ? e.message : String(e)}`);
    }
    await this.database.transaction((tx) => this.repo.finish(tx, key, status), {
      platformAdmin: true,
    });
    return status;
  }

  /** Undefined when there is nothing to send, or another run took it. */
  private claim(key: WeekMessageKey) {
    return this.database.transaction(
      async (tx) => {
        const people = await this.accounts.findMany(tx, [key.guardianUserId, key.studentUserId]);
        const parent = people.get(key.guardianUserId);
        const child = people.get(key.studentUserId);
        const held = await this.holdings.everythingOf(tx, key.studentUserId, HOLDINGS_MAX);
        const phone = parent?.phoneVerified ? parent.phone : null;
        const send =
          !!parent && !parent.closed && !!child && !!phone && held.some((h) => h.current);
        if (!(await this.repo.claim(tx, key, send ? 'SENDING' : 'SKIPPED')) || !send) return;
        return { phone, locale: parent.preferredLocale, child: child.fullName };
      },
      { platformAdmin: true },
    );
  }
}
