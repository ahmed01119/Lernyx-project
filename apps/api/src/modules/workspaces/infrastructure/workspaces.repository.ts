import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, gte, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { auditLogs } from '../../admin/infrastructure/audit-log.schema.js';
import {
  type InvitationRow,
  type MemberRow,
  type RoleRow,
  type WorkspaceRow,
  workspaceInvitations,
  workspaceMemberRoles,
  workspaceMembers,
  workspaceRoles,
  workspaces,
  workspaceStudents,
} from './workspaces.schema.js';

const now = () => sql`now()`;

/**
 * Data access for workspaces and staff. Tenant tables are row-level secured: every method
 * expects the transaction to be scoped to the workspace (or, for "my" queries, to the user).
 */
@Injectable()
export class WorkspacesRepository {
  // ---- Workspaces (not row-level secured) ----

  async findWorkspace(tx: Tx, id: string): Promise<WorkspaceRow | undefined> {
    const [row] = await tx
      .select()
      .from(workspaces)
      .where(and(eq(workspaces.id, id), isNull(workspaces.deletedAt)));
    return row;
  }

  async findTeacherWorkspaceOf(tx: Tx, ownerUserId: string): Promise<WorkspaceRow | undefined> {
    const [row] = await tx
      .select()
      .from(workspaces)
      .where(
        and(
          eq(workspaces.ownerUserId, ownerUserId),
          eq(workspaces.type, 'TEACHER'),
          isNull(workspaces.deletedAt),
        ),
      );
    return row;
  }

  async isSlugTaken(tx: Tx, slug: string, exceptWorkspaceId?: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(
        and(
          eq(workspaces.slug, slug),
          isNull(workspaces.deletedAt),
          exceptWorkspaceId ? ne(workspaces.id, exceptWorkspaceId) : undefined,
        ),
      );
    return row !== undefined;
  }

  async insertWorkspace(
    tx: Tx,
    data: Pick<WorkspaceRow, 'type' | 'name' | 'slug' | 'ownerUserId' | 'contactPhone'>,
  ): Promise<WorkspaceRow> {
    const [row] = await tx.insert(workspaces).values(data).returning();
    return row;
  }

  /** Edits an application and puts it back in the review queue. */
  async resubmitApplication(
    tx: Tx,
    id: string,
    data: Pick<WorkspaceRow, 'name' | 'slug' | 'contactPhone'>,
  ): Promise<WorkspaceRow> {
    const [row] = await tx
      .update(workspaces)
      .set({
        ...data,
        status: 'PENDING_APPROVAL',
        submittedAt: now(),
        rejectionReason: null,
        reviewedAt: null,
        reviewedByUserId: null,
      })
      .where(eq(workspaces.id, id))
      .returning();
    return row;
  }

  // ---- "Mine": rows of the signed-in user, readable without a workspace scope ----

  /** Workspaces where the user is an active member (owners included), with their membership. */
  async listMemberships(
    tx: Tx,
    userId: string,
  ): Promise<{ workspace: WorkspaceRow; member: MemberRow }[]> {
    return tx
      .select({ workspace: workspaces, member: workspaceMembers })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(
        and(
          eq(workspaceMembers.userId, userId),
          eq(workspaceMembers.status, 'ACTIVE'),
          isNull(workspaces.deletedAt),
        ),
      )
      .orderBy(asc(workspaceMembers.createdAt));
  }

  /** Whether the user owns a teacher workspace and whether they are staff somewhere else. */
  async staffRolesOf(
    tx: Tx,
    userId: string,
  ): Promise<{ isTeacher: boolean; isAssistant: boolean }> {
    const memberships = await this.listMemberships(tx, userId);
    return {
      isTeacher: memberships.some((m) => m.member.isOwner && m.workspace.type === 'TEACHER'),
      isAssistant: memberships.some((m) => !m.member.isOwner),
    };
  }

  // ---- Members ----

  async findActiveMemberByUser(
    tx: Tx,
    workspaceId: string,
    userId: string,
  ): Promise<MemberRow | undefined> {
    const [row] = await tx
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
          eq(workspaceMembers.status, 'ACTIVE'),
        ),
      );
    return row;
  }

  async findActiveMember(tx: Tx, memberId: string): Promise<MemberRow | undefined> {
    const [row] = await tx
      .select()
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.id, memberId), eq(workspaceMembers.status, 'ACTIVE')));
    return row;
  }

  async listActiveMembers(tx: Tx): Promise<MemberRow[]> {
    return tx
      .select()
      .from(workspaceMembers)
      .where(eq(workspaceMembers.status, 'ACTIVE'))
      .orderBy(desc(workspaceMembers.isOwner), asc(workspaceMembers.createdAt));
  }

  async insertMember(
    tx: Tx,
    data: Pick<MemberRow, 'workspaceId' | 'userId' | 'isOwner' | 'extraPermissions'>,
  ): Promise<MemberRow> {
    const [row] = await tx.insert(workspaceMembers).values(data).returning();
    return row;
  }

  async setExtraPermissions(tx: Tx, memberId: string, extraPermissions: string[]): Promise<void> {
    await tx
      .update(workspaceMembers)
      .set({ extraPermissions })
      .where(eq(workspaceMembers.id, memberId));
  }

  async removeMember(tx: Tx, memberId: string): Promise<void> {
    await tx
      .update(workspaceMembers)
      .set({ status: 'REMOVED', removedAt: now() })
      .where(eq(workspaceMembers.id, memberId));
    await tx.delete(workspaceMemberRoles).where(eq(workspaceMemberRoles.memberId, memberId));
  }

  async touchMember(tx: Tx, memberId: string): Promise<void> {
    await tx
      .update(workspaceMembers)
      .set({ lastActiveAt: now() })
      .where(eq(workspaceMembers.id, memberId));
  }

  /** Role ids of each member, keyed by member id. */
  async memberRoleIds(tx: Tx, memberIds: string[]): Promise<Map<string, string[]>> {
    const result = new Map<string, string[]>(memberIds.map((id) => [id, []]));
    if (memberIds.length === 0) return result;
    const rows = await tx
      .select({ memberId: workspaceMemberRoles.memberId, roleId: workspaceMemberRoles.roleId })
      .from(workspaceMemberRoles)
      .where(inArray(workspaceMemberRoles.memberId, memberIds));
    for (const row of rows) result.get(row.memberId)?.push(row.roleId);
    return result;
  }

  async replaceMemberRoles(
    tx: Tx,
    workspaceId: string,
    memberId: string,
    roleIds: string[],
  ): Promise<void> {
    await tx.delete(workspaceMemberRoles).where(eq(workspaceMemberRoles.memberId, memberId));
    if (roleIds.length === 0) return;
    await tx
      .insert(workspaceMemberRoles)
      .values(roleIds.map((roleId) => ({ workspaceId, memberId, roleId })));
  }

  // ---- Roles ----

  /** In creation order (UUIDv7 ids), so presets keep their catalog order. */
  async listRoles(tx: Tx): Promise<RoleRow[]> {
    return tx.select().from(workspaceRoles).orderBy(asc(workspaceRoles.id));
  }

  async findRolesByIds(tx: Tx, ids: string[]): Promise<RoleRow[]> {
    if (ids.length === 0) return [];
    return tx.select().from(workspaceRoles).where(inArray(workspaceRoles.id, ids));
  }

  async roleMemberCounts(tx: Tx): Promise<Map<string, number>> {
    const rows = await tx
      .select({ roleId: workspaceMemberRoles.roleId, value: count() })
      .from(workspaceMemberRoles)
      .groupBy(workspaceMemberRoles.roleId);
    return new Map(rows.map((r) => [r.roleId, r.value]));
  }

  async insertRoles(
    tx: Tx,
    roles: Pick<RoleRow, 'workspaceId' | 'name' | 'description' | 'presetKey' | 'permissions'>[],
  ): Promise<RoleRow[]> {
    if (roles.length === 0) return [];
    return tx.insert(workspaceRoles).values(roles).returning();
  }

  async updateRole(
    tx: Tx,
    id: string,
    data: Pick<RoleRow, 'name' | 'description' | 'permissions'>,
  ): Promise<RoleRow> {
    const [row] = await tx
      .update(workspaceRoles)
      .set(data)
      .where(eq(workspaceRoles.id, id))
      .returning();
    return row;
  }

  async deleteRole(tx: Tx, id: string): Promise<void> {
    await tx.delete(workspaceRoles).where(eq(workspaceRoles.id, id));
  }

  // ---- Invitations ----

  async insertInvitation(
    tx: Tx,
    data: Pick<
      InvitationRow,
      'workspaceId' | 'email' | 'roleIds' | 'extraPermissions' | 'invitedByUserId' | 'expiresAt'
    >,
  ): Promise<InvitationRow> {
    const [row] = await tx.insert(workspaceInvitations).values(data).returning();
    return row;
  }

  async findInvitation(tx: Tx, id: string): Promise<InvitationRow | undefined> {
    const [row] = await tx
      .select()
      .from(workspaceInvitations)
      .where(eq(workspaceInvitations.id, id));
    return row;
  }

  async listInvitations(tx: Tx, limit: number): Promise<InvitationRow[]> {
    return tx
      .select()
      .from(workspaceInvitations)
      .orderBy(desc(workspaceInvitations.createdAt))
      .limit(limit);
  }

  /** Pending invitations to `email` in the scoped workspace (a new one replaces them). */
  async revokePendingFor(tx: Tx, email: string): Promise<void> {
    await tx
      .update(workspaceInvitations)
      .set({ status: 'REVOKED', respondedAt: now() })
      .where(
        and(eq(workspaceInvitations.email, email), eq(workspaceInvitations.status, 'PENDING')),
      );
  }

  async setInvitationStatus(
    tx: Tx,
    id: string,
    status: 'ACCEPTED' | 'DECLINED' | 'REVOKED',
    acceptedByUserId?: string,
  ): Promise<void> {
    await tx
      .update(workspaceInvitations)
      .set({ status, respondedAt: now(), acceptedByUserId })
      .where(eq(workspaceInvitations.id, id));
  }

  /** Open invitations sent to the scoped `app.user_email`, across workspaces. */
  async listOpenInvitationsForEmail(
    tx: Tx,
    email: string,
  ): Promise<{ invitation: InvitationRow; workspace: WorkspaceRow }[]> {
    return tx
      .select({ invitation: workspaceInvitations, workspace: workspaces })
      .from(workspaceInvitations)
      .innerJoin(workspaces, eq(workspaces.id, workspaceInvitations.workspaceId))
      .where(
        and(
          eq(workspaceInvitations.email, email),
          eq(workspaceInvitations.status, 'PENDING'),
          gt(workspaceInvitations.expiresAt, now()),
          isNull(workspaces.deletedAt),
        ),
      )
      .orderBy(desc(workspaceInvitations.createdAt));
  }

  // ---- Students ----

  async isActiveStudent(tx: Tx, studentUserId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: workspaceStudents.id })
      .from(workspaceStudents)
      .where(
        and(
          eq(workspaceStudents.studentUserId, studentUserId),
          eq(workspaceStudents.status, 'ACTIVE'),
        ),
      );
    return row !== undefined;
  }

  // ---- Staff activity (audit log of the scoped workspace) ----

  /** User ids of everyone who is or was non-owner staff of the scoped workspace, keyed to member id. */
  async staffUserIds(tx: Tx): Promise<Map<string, string>> {
    const rows = await tx
      .select({ id: workspaceMembers.id, userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.isOwner, false))
      .orderBy(asc(workspaceMembers.createdAt));
    // A re-invited user has several member rows; the latest one represents them.
    return new Map(rows.map((r) => [r.userId, r.id]));
  }

  async staffActivity(
    tx: Tx,
    actorUserIds: string[],
    limit: number,
    // Exact timestamp text (microseconds), as returned in `cursorTime`.
    before?: { occurredAt: string; id: string },
  ) {
    if (actorUserIds.length === 0) return [];
    return tx
      .select({
        id: auditLogs.id,
        occurredAt: auditLogs.occurredAt,
        cursorTime: sql<string>`${auditLogs.occurredAt}::text`,
        actorUserId: auditLogs.actorUserId,
        action: auditLogs.action,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
      })
      .from(auditLogs)
      .where(
        and(
          inArray(auditLogs.actorUserId, actorUserIds),
          before
            ? or(
                sql`${auditLogs.occurredAt} < ${before.occurredAt}::timestamptz`,
                and(
                  sql`${auditLogs.occurredAt} = ${before.occurredAt}::timestamptz`,
                  lt(auditLogs.id, before.id),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(desc(auditLogs.occurredAt), desc(auditLogs.id))
      .limit(limit);
  }

  /** Action counts per actor and action since `since`. */
  async actionCounts(tx: Tx, actorUserIds: string[], since: Date) {
    if (actorUserIds.length === 0) return [];
    return tx
      .select({ actorUserId: auditLogs.actorUserId, action: auditLogs.action, value: count() })
      .from(auditLogs)
      .where(and(inArray(auditLogs.actorUserId, actorUserIds), gte(auditLogs.occurredAt, since)))
      .groupBy(auditLogs.actorUserId, auditLogs.action);
  }
}
