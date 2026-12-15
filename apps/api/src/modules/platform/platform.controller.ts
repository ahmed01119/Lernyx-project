import { Controller, Get, Query } from '@nestjs/common';
import {
  adminAuditQuerySchema,
  type AdminAuditEntry,
  type AdminDashboard,
  type WorkspaceStatus,
} from '@edu/shared';
import type { z } from 'zod';
import { DatabaseService } from '../../database/database.service.js';
import { AuditLogReader } from '../admin/infrastructure/audit-log.reader.js';
import { AccountDirectory } from '../identity/application/account-directory.js';
import { AdminRoute } from '../identity/interface/admin.guard.js';
import { WorkspacesRepository } from '../workspaces/infrastructure/workspaces.repository.js';

/** Super Admin overview: platform numbers and the platform-wide audit log (M0.5). */
@Controller('admin')
@AdminRoute()
export class PlatformController {
  constructor(
    private readonly database: DatabaseService,
    private readonly accounts: AccountDirectory,
    private readonly workspaces: WorkspacesRepository,
    private readonly auditLog: AuditLogReader,
  ) {}

  @Get('dashboard')
  async dashboard(): Promise<{ data: AdminDashboard }> {
    return {
      data: await this.database.transaction(async (tx) => {
        const users = await this.accounts.counts(tx);
        const byStatus = await this.workspaces.countWorkspacesByStatus(tx);
        const workspaces: Record<WorkspaceStatus, number> = {
          PENDING_APPROVAL: 0,
          ACTIVE: 0,
          REJECTED: 0,
          SUSPENDED: 0,
        };
        for (const row of byStatus) workspaces[row.status] = row.value;
        return { users, workspaces, staffMembers: await this.workspaces.countStaff(tx) };
      }),
    };
  }

  /** Every audited action on the platform, newest first; filter by workspace, actor or action. */
  @Get('audit-logs')
  async auditLogs(
    @Query({ schema: adminAuditQuerySchema }) query: z.output<typeof adminAuditQuerySchema>,
  ): Promise<{ data: AdminAuditEntry[]; nextCursor: string | null }> {
    return this.database.transaction(async (tx) => {
      const { rows, nextCursor } = await this.auditLog.page(
        tx,
        {
          workspaceId: query.workspaceId,
          actorUserId: query.actorUserId,
          actionPrefix: query.action,
        },
        query.limit,
        query.cursor,
      );
      const names = await this.accounts.findMany(
        tx,
        rows.flatMap((r) => (r.actorUserId ? [r.actorUserId] : [])),
      );
      return {
        data: rows.map((r) => ({
          id: r.id,
          occurredAt: r.occurredAt.toISOString(),
          workspaceId: r.workspaceId,
          actorType: r.actorType,
          actorUserId: r.actorUserId,
          actorName: r.actorUserId ? (names.get(r.actorUserId)?.fullName ?? null) : null,
          action: r.action,
          entityType: r.entityType,
          entityId: r.entityId,
          before: r.before,
          after: r.after,
          ip: r.ip,
        })),
        nextCursor,
      };
    });
  }
}
