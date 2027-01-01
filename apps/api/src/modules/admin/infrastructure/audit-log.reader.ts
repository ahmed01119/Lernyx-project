import { HttpStatus, Injectable } from '@nestjs/common';
import { and, count, desc, eq, gte, inArray, like, lt, or, sql, type SQL } from 'drizzle-orm';
import { AppError } from '../../../common/errors/app-error.js';
import type { Tx } from '../../../database/database.service.js';
import { auditLogs } from './audit-log.schema.js';

export interface AuditFilter {
  actorUserIds?: string[];
  workspaceId?: string;
  actorUserId?: string;
  actionPrefix?: string;
}

/**
 * Reads the audit log for other modules (supervision, Super Admin). Row-level security limits
 * the rows to the transaction's workspace, or to everything for a verified Super Admin.
 * Pages are newest first; the cursor carries the exact database timestamp (microseconds).
 */
@Injectable()
export class AuditLogReader {
  async page(tx: Tx, filter: AuditFilter, limit: number, cursor?: string) {
    if (filter.actorUserIds?.length === 0) return { rows: [], nextCursor: null };
    const before = decodeCursor(cursor);
    const rows = await tx
      .select({
        id: auditLogs.id,
        occurredAt: auditLogs.occurredAt,
        cursorTime: sql<string>`${auditLogs.occurredAt}::text`,
        workspaceId: auditLogs.workspaceId,
        actorType: auditLogs.actorType,
        actorUserId: auditLogs.actorUserId,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        before: auditLogs.before,
        after: auditLogs.after,
        ip: auditLogs.ip,
      })
      .from(auditLogs)
      .where(
        and(
          ...conditions(filter),
          before
            ? or(
                sql`${auditLogs.occurredAt} < ${before.time}::timestamptz`,
                and(
                  sql`${auditLogs.occurredAt} = ${before.time}::timestamptz`,
                  lt(auditLogs.id, before.id),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(desc(auditLogs.occurredAt), desc(auditLogs.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      rows: page,
      nextCursor: rows.length > limit && last ? encodeCursor(last.cursorTime, last.id) : null,
    };
  }

  /** When `action` was done since `from`, for the worker's watch (M12.5). */
  since(tx: Tx, action: string, from: Date): Promise<{ id: string; occurredAt: Date }[]> {
    return tx
      .select({ id: auditLogs.id, occurredAt: auditLogs.occurredAt })
      .from(auditLogs)
      .where(and(eq(auditLogs.action, action), gte(auditLogs.occurredAt, from)));
  }

  /** Number of actions per actor and action since `since`. */
  async actionCounts(tx: Tx, actorUserIds: string[], since: Date) {
    if (actorUserIds.length === 0) return [];
    return tx
      .select({ actorUserId: auditLogs.actorUserId, action: auditLogs.action, value: count() })
      .from(auditLogs)
      .where(and(inArray(auditLogs.actorUserId, actorUserIds), gte(auditLogs.occurredAt, since)))
      .groupBy(auditLogs.actorUserId, auditLogs.action);
  }
}

function conditions(filter: AuditFilter): SQL[] {
  const result: SQL[] = [];
  if (filter.actorUserIds) result.push(inArray(auditLogs.actorUserId, filter.actorUserIds));
  if (filter.workspaceId) result.push(eq(auditLogs.workspaceId, filter.workspaceId));
  if (filter.actorUserId) result.push(eq(auditLogs.actorUserId, filter.actorUserId));
  // The prefix is validated as [a-z0-9_.] by the request schema, so it holds no LIKE wildcards.
  if (filter.actionPrefix) result.push(like(auditLogs.action, `${filter.actionPrefix}%`));
  return result;
}

// PostgreSQL timestamptz text, e.g. 2026-12-15 10:00:00.123456+00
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
