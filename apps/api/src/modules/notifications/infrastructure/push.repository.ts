import { Injectable } from '@nestjs/common';
import type { AppPlatform, Locale } from '@edu/shared';
import { and, eq, gt, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { notifications, pushDevices } from './notification.schema.js';

/** A little above what one batch takes to send: a worker that stops halfway leaves it to the next. */
const LEASE = sql`now() + interval '2 minutes'`;

/** Phones, and what is waiting to be sent to them (M11.3). */
@Injectable()
export class PushRepository {
  /**
   * This phone is now this session's. Runs in the platform's scope: the phone may still be another
   * account's, who signed out without a connection.
   */
  async register(
    tx: Tx,
    device: {
      userId: string;
      sessionId: string;
      installationId: string;
      platform: AppPlatform;
      locale: Locale;
    },
  ): Promise<void> {
    await tx
      .delete(pushDevices)
      .where(
        or(
          eq(pushDevices.installationId, device.installationId),
          eq(pushDevices.sessionId, device.sessionId),
        ),
      );
    await tx.insert(pushDevices).values(device);
  }

  async remove(tx: Tx, userId: string, sessionId: string): Promise<void> {
    await tx
      .delete(pushDevices)
      .where(and(eq(pushDevices.userId, userId), eq(pushDevices.sessionId, sessionId)));
  }

  async removeMany(tx: Tx, ids: string[]): Promise<void> {
    if (ids.length) await tx.delete(pushDevices).where(inArray(pushDevices.id, ids));
  }

  async devicesOf(tx: Tx, userIds: string[]) {
    if (userIds.length === 0) return [];
    return tx
      .select({
        id: pushDevices.id,
        userId: pushDevices.userId,
        sessionId: pushDevices.sessionId,
        installationId: pushDevices.installationId,
        platform: pushDevices.platform,
        locale: pushDevices.locale,
      })
      .from(pushDevices)
      .where(inArray(pushDevices.userId, userIds));
  }

  /** Nothing is sent of what was read meanwhile, or is older than this. */
  async drop(tx: Tx, before: Date): Promise<void> {
    await tx
      .update(notifications)
      .set({ pushAt: null })
      .where(
        and(
          isNotNull(notifications.pushAt),
          or(isNotNull(notifications.readAt), lt(notifications.lastAt, before)),
        ),
      );
  }

  /** Takes the next ones to send, for two minutes. */
  async claim(tx: Tx, limit: number) {
    const due = tx
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(lte(notifications.pushAt, sql`now()`), isNull(notifications.readAt)))
      .orderBy(notifications.pushAt)
      .limit(limit)
      .for('update', { skipLocked: true });
    return tx
      .update(notifications)
      .set({ pushAt: LEASE, pushTries: sql`${notifications.pushTries} + 1` })
      .where(inArray(notifications.id, due))
      .returning({
        id: notifications.id,
        userId: notifications.userId,
        kind: notifications.kind,
        params: notifications.params,
        tries: notifications.pushTries,
      });
  }

  /** Done with, unless another folded into it meanwhile, which starts its tries again. */
  async finish(tx: Tx, ids: string[], retryAt: Date | null): Promise<void> {
    if (ids.length === 0) return;
    await tx
      .update(notifications)
      .set({ pushAt: retryAt })
      .where(and(inArray(notifications.id, ids), gt(notifications.pushTries, 0)));
  }
}
