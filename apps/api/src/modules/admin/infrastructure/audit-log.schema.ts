import { index, inet, jsonb, pgEnum, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { timestamptz, uuidv7Id } from '../../../database/columns.js';

export const auditActorType = pgEnum('audit_actor_type', ['USER', 'PLATFORM_ADMIN', 'SYSTEM']);

/**
 * Append-only record of changes to sensitive data (section 8.1, C6).
 * - Partitioned by month on `occurred_at` (hand-written in the migration; Drizzle cannot express it),
 *   so the primary key must include `occurred_at`.
 * - No `updated_at`: rows are never updated. The app role may only SELECT and INSERT.
 * - `workspace_id` is NULL for platform-level actions (Super Admin, system jobs).
 * - Actor and entity ids are not foreign keys on purpose: audit rows must outlive anonymised users
 *   and archived entities, and partitions stay cheap to drop when retention expires.
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuidv7Id(),
    occurredAt: timestamptz().notNull().defaultNow(),
    workspaceId: uuid(),
    actorType: auditActorType().notNull(),
    actorUserId: uuid(),
    // Dotted verb, e.g. `attendance.update`, `workspace.member.add`.
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: uuid(),
    before: jsonb(),
    after: jsonb(),
    requestId: text(),
    ip: inet(),
    userAgent: text(),
  },
  (t) => [
    primaryKey({ columns: [t.occurredAt, t.id] }),
    // Workspace activity log, newest first.
    index().on(t.workspaceId, t.occurredAt.desc()),
    // History of one record (e.g. corrections to an attendance record or a grade).
    index().on(t.entityType, t.entityId, t.occurredAt.desc()),
  ],
);

export type AuditLogRow = typeof auditLogs.$inferSelect;
