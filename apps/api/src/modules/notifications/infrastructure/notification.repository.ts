import { HttpStatus, Injectable } from '@nestjs/common';
import { goesToPhone, type NotificationKind, type NotificationParams } from '@edu/shared';
import { and, count, desc, eq, inArray, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import { AppError } from '../../../common/errors/app-error.js';
import type { Tx } from '../../../database/database.service.js';
import { notifications } from './notification.schema.js';

export interface NewNotification {
  workspaceId: string | null;
  kind: NotificationKind;
  params: NotificationParams;
  link: string | null;
  groupKey?: string;
  dedupeKey?: string;
  count?: number;
}

/** Rows per insert: a release to a big course is written in several. */
const BATCH = 500;

/** Leaves these kinds out. */
const not = (kinds: readonly NotificationKind[]) =>
  kinds.length ? notInArray(notifications.kind, [...kinds]) : undefined;

@Injectable()
export class NotificationRepository {
  /**
   * One row per user. With a group key, an unread one of the same group takes the new values and
   * its count goes up; with a dedupe key, a user who already had it gets nothing.
   */
  async insert(tx: Tx, userIds: string[], n: NewNotification): Promise<void> {
    const unique = [...new Set(userIds)];
    const pushAt = goesToPhone(n.kind, n.link) ? sql`now()` : null;
    for (let i = 0; i < unique.length; i += BATCH) {
      const values = unique.slice(i, i + BATCH).map((userId) => ({
        userId,
        workspaceId: n.workspaceId,
        kind: n.kind,
        params: n.params,
        link: n.link,
        groupKey: n.groupKey ?? null,
        dedupeKey: n.dedupeKey ?? null,
        count: n.count ?? 1,
        pushAt,
      }));
      const insert = tx.insert(notifications).values(values);
      if (n.groupKey) {
        await insert.onConflictDoUpdate({
          target: [notifications.userId, notifications.groupKey],
          targetWhere: sql`${notifications.readAt} is null and ${notifications.groupKey} is not null`,
          set: {
            count: sql`${notifications.count} + excluded.count`,
            params: sql`excluded.params`,
            link: sql`excluded.link`,
            lastAt: sql`now()`,
            pushAt: sql`excluded.push_at`,
            pushTries: 0,
          },
        });
      } else if (n.dedupeKey) {
        await insert.onConflictDoNothing({
          target: [notifications.userId, notifications.dedupeKey],
          where: sql`${notifications.dedupeKey} is not null`,
        });
      } else {
        await insert;
      }
    }
  }

  /** The user's notifications, the latest first. */
  async page(
    tx: Tx,
    userId: string,
    limit: number,
    cursor?: string,
    without: readonly NotificationKind[] = [],
  ) {
    const before = decodeCursor(cursor);
    const rows = await tx
      .select({
        id: notifications.id,
        kind: notifications.kind,
        params: notifications.params,
        link: notifications.link,
        count: notifications.count,
        readAt: notifications.readAt,
        lastAt: notifications.lastAt,
        cursorTime: sql<string>`${notifications.lastAt}::text`,
      })
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, userId),
          not(without),
          before
            ? or(
                sql`${notifications.lastAt} < ${before.time}::timestamptz`,
                and(
                  sql`${notifications.lastAt} = ${before.time}::timestamptz`,
                  lt(notifications.id, before.id),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(desc(notifications.lastAt), desc(notifications.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      rows: page,
      nextCursor: rows.length > limit && last ? encodeCursor(last.cursorTime, last.id) : null,
    };
  }

  async unread(tx: Tx, userId: string, without: readonly NotificationKind[] = []): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt), not(without)));
    return row.value;
  }

  /** Marks one of the user's own as read; undefined when it is not theirs. */
  async open(tx: Tx, userId: string, id: string): Promise<{ link: string | null } | undefined> {
    const [row] = await tx
      .update(notifications)
      .set({ readAt: sql`coalesce(${notifications.readAt}, now())` })
      .where(and(eq(notifications.id, id), eq(notifications.userId, userId)))
      .returning({ link: notifications.link });
    return row;
  }

  /** Marks some (or, without ids, all) of the user's unread notifications as read. */
  async markRead(
    tx: Tx,
    userId: string,
    ids?: string[],
    without: readonly NotificationKind[] = [],
  ): Promise<void> {
    await tx
      .update(notifications)
      .set({ readAt: sql`now()` })
      .where(
        and(
          eq(notifications.userId, userId),
          isNull(notifications.readAt),
          not(without),
          ids ? inArray(notifications.id, ids) : undefined,
        ),
      );
  }
}

// PostgreSQL timestamptz text, e.g. 2026-12-24 10:00:00.123456+00
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/;
const UUID = /^[0-9a-f-]{36}$/;

function encodeCursor(time: string, id: string): string {
  return Buffer.from(`${time}|${id}`).toString('base64url');
}

function decodeCursor(cursor: string | undefined): { time: string; id: string } | undefined {
  if (!cursor) return undefined;
  const [time, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  if (!time || !id || !CURSOR_TIME.test(time) || !UUID.test(id)) {
    throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
      errors: [{ field: 'cursor', code: 'INVALID' }],
    });
  }
  return { time, id };
}
