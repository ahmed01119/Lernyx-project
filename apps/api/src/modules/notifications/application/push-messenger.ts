import { Inject, Injectable, Logger } from '@nestjs/common';
import { type NotificationKind, pushText } from '@edu/shared';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { PushRepository } from '../infrastructure/push.repository.js';
import { PUSH_SENDER, type PushResult, type PushSender } from './push-sender.port.js';

const BATCH = 200;
/** Batches in one run; the next run is seconds later. */
const BATCHES = 25;
const AT_ONCE = 20;
const TRIES = 3;
/** One that could not be sent for this long is old news: it is in the app anyway. */
const STALE_MS = 3_600_000;
const DAY_S = 86_400;
/** A class is over by the time a phone that was off comes back. */
const TTL_S: Partial<Record<NotificationKind, number>> = { LIVE_SOON: 1_800, LIVE_STARTED: 1_800 };

type Claimed = Awaited<ReturnType<PushRepository['claim']>>[number];

/**
 * Run by the worker every few seconds (M11.3): sends what was just written to the bell to the
 * person's phones as well. A notification is written with the change it tells about and only marked
 * for phones, so nothing is sent for a change that was undone, and nothing waits for Firebase.
 */
@Injectable()
export class PushMessenger {
  private readonly logger = new Logger(PushMessenger.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: PushRepository,
    private readonly accounts: AccountDirectory,
    @Inject(PUSH_SENDER) private readonly sender: PushSender,
  ) {}

  /** Returns how many phones got one. */
  async run(now = new Date()): Promise<number> {
    await this.scoped((tx) => this.repo.drop(tx, new Date(now.getTime() - STALE_MS)));
    if (!this.sender.ready) return 0;
    let sent = 0;
    for (let i = 0; i < BATCHES; i++) {
      const batch = await this.batch();
      sent += batch.sent;
      if (batch.size < BATCH || batch.down) break;
    }
    return sent;
  }

  private async batch(): Promise<{ size: number; sent: number; down: boolean }> {
    const { claimed, devices } = await this.scoped(async (tx) => {
      const claimed = await this.repo.claim(tx, BATCH);
      const all = await this.repo.devicesOf(tx, [...new Set(claimed.map((n) => n.userId))]);
      const open = await this.accounts.openSessions(
        tx,
        all.map((d) => d.sessionId),
      );
      await this.repo.removeMany(
        tx,
        all.filter((d) => !open.has(d.sessionId)).map((d) => d.id),
      );
      return { claimed, devices: all.filter((d) => open.has(d.sessionId)) };
    });
    if (claimed.length === 0) return { size: 0, sent: 0, down: false };

    const jobs = claimed.flatMap((n) =>
      devices.filter((d) => d.userId === n.userId).map((device) => ({ n, device })),
    );
    const gone = new Set<string>();
    const results = new Map<Claimed, PushResult[]>();
    for (let i = 0; i < jobs.length; i += AT_ONCE) {
      await Promise.all(
        jobs.slice(i, i + AT_ONCE).map(async ({ n, device }) => {
          const text = pushText(n.kind, n.params, device.locale);
          if (!text || gone.has(device.id)) return;
          const result = await this.sender.send({
            ...text,
            installationId: device.installationId,
            notificationId: n.id,
            ttlSeconds: TTL_S[n.kind] ?? DAY_S,
          });
          if (result === 'GONE') gone.add(device.id);
          results.set(n, [...(results.get(n) ?? []), result]);
        }),
      );
    }

    // Tried again only when none of the person's phones has it, so no phone rings twice.
    const again = claimed.filter((n) => {
      const r = results.get(n) ?? [];
      return n.tries < TRIES && r.includes('RETRY') && !r.includes('SENT');
    });
    await this.scoped(async (tx) => {
      await this.repo.removeMany(tx, [...gone]);
      await this.repo.finish(
        tx,
        claimed.filter((n) => !again.includes(n)).map((n) => n.id),
        null,
      );
      await this.repo.finish(
        tx,
        again.map((n) => n.id),
        new Date(Date.now() + 60_000),
      );
    });

    const all = [...results.values()].flat();
    const down = all.length > 0 && all.every((r) => r === 'RETRY');
    if (down) this.logger.warn('Firebase takes no notifications now');
    return { size: claimed.length, sent: all.filter((r) => r === 'SENT').length, down };
  }

  private scoped<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.database.transaction(work, { platformAdmin: true });
  }
}
