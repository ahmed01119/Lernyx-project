import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import type { AuditEntry } from '../application/audit-entry.js';
import { auditLogs } from './audit-log.schema.js';
import { requestContext } from '../../../common/request-context/request-context.js';

/**
 * Writes audit rows inside the caller's transaction, so the change and its audit record
 * commit or roll back together. The workspace comes from the transaction's RLS scope,
 * which the policy also enforces: a row can only be written for the scoped workspace.
 */
@Injectable()
export class AuditLogWriter {
  async record(tx: Tx, entry: AuditEntry): Promise<void> {
    const context = requestContext.get();
    const actorUserId = entry.actorUserId ?? context?.userId;
    await tx.insert(auditLogs).values({
      workspaceId: sql`nullif(current_setting('app.workspace_id', true), '')::uuid`,
      actorType:
        entry.actorType ??
        (context?.platformAdmin ? 'PLATFORM_ADMIN' : actorUserId ? 'USER' : 'SYSTEM'),
      actorUserId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId,
      before: entry.before,
      after: entry.after,
      requestId: context?.requestId,
      ip: context?.ip,
      userAgent: context?.userAgent,
    });
  }
}
