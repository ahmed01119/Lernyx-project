import { Injectable } from '@nestjs/common';
import type { WorkspaceStatus } from '@edu/shared';
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { type Period, periodBounds } from '../../../database/period.js';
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

  async findBySlug(tx: Tx, slug: string): Promise<WorkspaceRow | undefined> {
    const [row] = await tx
      .select()
      .from(workspaces)
      .where(and(eq(workspaces.slug, slug), isNull(workspaces.deletedAt)));
    return row;
  }

  async findTeacherWorkspaceOf(tx: Tx, ownerUserId: string): Promise<WorkspaceRow | undefined> {
    return this.findOwnWorkspaceOf(tx, ownerUserId, 'TEACHER');
  }

  /** The account's own teacher workspace or center: at most one of each (D65, D96). */
  async findOwnWorkspaceOf(
    tx: Tx,
    ownerUserId: string,
    type: WorkspaceRow['type'],
  ): Promise<WorkspaceRow | undefined> {
    const [row] = await tx
      .select()
      .from(workspaces)
      .where(
        and(
          eq(workspaces.ownerUserId, ownerUserId),
          eq(workspaces.type, type),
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
    data: Pick<WorkspaceRow, 'type' | 'name' | 'slug' | 'ownerUserId' | 'contactPhone'> &
      Partial<Pick<WorkspaceRow, 'governorate'>>,
  ): Promise<WorkspaceRow> {
    const [row] = await tx.insert(workspaces).values(data).returning();
    return row;
  }

  /** Edits an application and puts it back in the review queue. */
  async resubmitApplication(
    tx: Tx,
    id: string,
    data: Pick<WorkspaceRow, 'name' | 'slug' | 'contactPhone'> &
      Partial<Pick<WorkspaceRow, 'governorate'>>,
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

  /** One not refused: open, stopped, or waiting for review. */
  async ownsLiveWorkspace(tx: Tx, userId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(
        and(
          eq(workspaces.ownerUserId, userId),
          ne(workspaces.status, 'REJECTED'),
          isNull(workspaces.deletedAt),
        ),
      )
      .limit(1);
    return row !== undefined;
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
    data: Pick<MemberRow, 'workspaceId' | 'userId' | 'isOwner' | 'extraPermissions'> &
      Partial<Pick<MemberRow, 'isTeacher' | 'teacherSubjectIds' | 'teacherGradeLevelIds'>>,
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

  // ---- A center's teachers (M5.2) ----

  /** The scoped center's teachers, active and suspended, oldest first. */
  async listTeachers(tx: Tx): Promise<MemberRow[]> {
    return tx
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.isTeacher, true),
          inArray(workspaceMembers.status, ['ACTIVE', 'SUSPENDED']),
        ),
      )
      .orderBy(asc(workspaceMembers.createdAt));
  }

  async findTeacher(tx: Tx, memberId: string): Promise<MemberRow | undefined> {
    const [row] = await tx
      .select()
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.id, memberId),
          eq(workspaceMembers.isTeacher, true),
          inArray(workspaceMembers.status, ['ACTIVE', 'SUSPENDED']),
        ),
      );
    return row;
  }

  /** The user's teacher membership in a center, active or suspended. */
  async findTeacherByUser(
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
          eq(workspaceMembers.isTeacher, true),
          inArray(workspaceMembers.status, ['ACTIVE', 'SUSPENDED']),
        ),
      );
    return row;
  }

  /** Active teachers plus open teacher invitations: what the plan's teacher limit counts. */
  async countTeacherSeats(tx: Tx, workspaceId: string): Promise<number> {
    const [members] = await tx
      .select({ value: count() })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.isTeacher, true),
          eq(workspaceMembers.status, 'ACTIVE'),
        ),
      );
    const [invitations] = await tx
      .select({ value: count() })
      .from(workspaceInvitations)
      .where(
        and(
          eq(workspaceInvitations.workspaceId, workspaceId),
          eq(workspaceInvitations.asTeacher, true),
          eq(workspaceInvitations.status, 'PENDING'),
          gt(workspaceInvitations.expiresAt, now()),
        ),
      );
    return members.value + invitations.value;
  }

  async countActiveTeachers(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.isTeacher, true),
          eq(workspaceMembers.status, 'ACTIVE'),
        ),
      );
    return row.value;
  }

  async setTeacherProfile(
    tx: Tx,
    memberId: string,
    profile: { subjectIds: string[]; gradeLevelIds: string[] },
  ): Promise<void> {
    await tx
      .update(workspaceMembers)
      .set({ teacherSubjectIds: profile.subjectIds, teacherGradeLevelIds: profile.gradeLevelIds })
      .where(eq(workspaceMembers.id, memberId));
  }

  /** Sets each teacher's place and whether they are hidden on the center's page (M5.4a). */
  async setTeachersOnPage(
    tx: Tx,
    places: { memberId: string; position: number | null; hidden: boolean }[],
  ): Promise<void> {
    for (const p of places) {
      await tx
        .update(workspaceMembers)
        .set({ publicPosition: p.position, publicHidden: p.hidden })
        .where(eq(workspaceMembers.id, p.memberId));
    }
  }

  /** Suspends or brings back a teacher; their roles stay, so coming back restores their access. */
  async setTeacherSuspended(tx: Tx, memberId: string, suspended: boolean): Promise<MemberRow> {
    const [row] = await tx
      .update(workspaceMembers)
      .set(
        suspended
          ? { status: 'SUSPENDED', suspendedAt: now() }
          : { status: 'ACTIVE', suspendedAt: null },
      )
      .where(eq(workspaceMembers.id, memberId))
      .returning();
    return row;
  }

  /** Open teacher invitations of the scoped center, newest first. */
  async listOpenTeacherInvitations(tx: Tx): Promise<InvitationRow[]> {
    return tx
      .select()
      .from(workspaceInvitations)
      .where(
        and(
          eq(workspaceInvitations.asTeacher, true),
          eq(workspaceInvitations.status, 'PENDING'),
          gt(workspaceInvitations.expiresAt, now()),
        ),
      )
      .orderBy(desc(workspaceInvitations.createdAt));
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
    > &
      Partial<Pick<InvitationRow, 'asTeacher' | 'teacherSubjectIds' | 'teacherGradeLevelIds'>>,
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

  /** Open invitations of the scoped workspace (they count toward the assistant limit). */
  async countOpenInvitations(tx: Tx): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(workspaceInvitations)
      .where(
        and(
          eq(workspaceInvitations.status, 'PENDING'),
          gt(workspaceInvitations.expiresAt, now()),
          // Teacher invitations hold a teacher place instead (M5.2).
          eq(workspaceInvitations.asTeacher, false),
        ),
      );
    return row.value;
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

  // ---- Platform administration (Super Admin scope: row-level security shows every workspace) ----

  async adminListWorkspaces(
    tx: Tx,
    filter: {
      status?: WorkspaceRow['status'];
      type?: WorkspaceRow['type'];
      q?: string;
      ownerUserId?: string;
    },
    limit: number,
    cursor?: string,
  ): Promise<WorkspaceRow[]> {
    const pattern = filter.q ? `%${filter.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : undefined;
    return tx
      .select()
      .from(workspaces)
      .where(
        and(
          isNull(workspaces.deletedAt),
          filter.status ? eq(workspaces.status, filter.status) : undefined,
          filter.type ? eq(workspaces.type, filter.type) : undefined,
          pattern || filter.ownerUserId
            ? or(
                pattern ? ilike(workspaces.name, pattern) : undefined,
                pattern ? ilike(workspaces.slug, pattern) : undefined,
                filter.ownerUserId ? eq(workspaces.ownerUserId, filter.ownerUserId) : undefined,
              )
            : undefined,
          cursor ? lt(workspaces.id, cursor) : undefined,
        ),
      )
      .orderBy(desc(workspaces.id))
      .limit(limit);
  }

  async setWorkspaceStatus(
    tx: Tx,
    id: string,
    patch: Partial<
      Pick<WorkspaceRow, 'status' | 'reviewedAt' | 'reviewedByUserId' | 'rejectionReason'>
    >,
  ): Promise<WorkspaceRow> {
    const [row] = await tx.update(workspaces).set(patch).where(eq(workspaces.id, id)).returning();
    return row;
  }

  async countWorkspacesByStatus(tx: Tx) {
    return tx
      .select({ status: workspaces.status, value: count() })
      .from(workspaces)
      .where(isNull(workspaces.deletedAt))
      .groupBy(workspaces.status);
  }

  /**
   * Teacher workspaces with their owner's name, for the platform reports (M4.5c-1, Super Admin
   * scope). Deleted ones are left out.
   */
  async teacherDirectory(tx: Tx, limit: number) {
    const result = await tx.execute<{
      id: string;
      name: string;
      slug: string;
      status: WorkspaceStatus;
      owner: string;
    }>(sql`
      select w.id, w.name, w.slug, w.status, u.full_name as owner
      from workspaces w join users u on u.id = w.owner_user_id
      where w.type = 'TEACHER' and w.deleted_at is null
      order by w.name
      limit ${limit}`);
    return result.rows;
  }

  /** Teacher applications sent, approved and rejected in the period (M4.5c-1). */
  async applications(tx: Tx, p: Period) {
    const { start, end } = periodBounds(p);
    const result = await tx.execute<{
      applied: number | string;
      approved: number | string;
      rejected: number | string;
    }>(sql`
      select
        count(*) filter (where submitted_at >= ${start} and submitted_at < ${end}) as applied,
        count(*) filter (where status <> 'PENDING_APPROVAL' and status <> 'REJECTED'
          and reviewed_at >= ${start} and reviewed_at < ${end}) as approved,
        count(*) filter (where status = 'REJECTED'
          and reviewed_at >= ${start} and reviewed_at < ${end}) as rejected
      from workspaces where type = 'TEACHER' and deleted_at is null`);
    const r = result.rows[0];
    return {
      applied: Number(r?.applied ?? 0),
      approved: Number(r?.approved ?? 0),
      rejected: Number(r?.rejected ?? 0),
    };
  }

  /** Active non-owner members; across all workspaces in Super Admin scope. */
  async countStaff(tx: Tx, workspaceId?: string): Promise<number> {
    const [row] = await tx
      .select({ value: count() })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.isOwner, false),
          eq(workspaceMembers.status, 'ACTIVE'),
          // A center's teachers have their own limit (M5.2).
          eq(workspaceMembers.isTeacher, false),
          workspaceId ? eq(workspaceMembers.workspaceId, workspaceId) : undefined,
        ),
      );
    return row.value;
  }

  /** Joins a student to a workspace, or brings back one who was removed (D50). */
  async studentStatus(tx: Tx, workspaceId: string, studentUserId: string) {
    const [row] = await tx
      .select({ status: workspaceStudents.status })
      .from(workspaceStudents)
      .where(
        and(
          eq(workspaceStudents.workspaceId, workspaceId),
          eq(workspaceStudents.studentUserId, studentUserId),
        ),
      );
    return row?.status;
  }

  async enrolStudent(tx: Tx, workspaceId: string, studentUserId: string): Promise<void> {
    await tx
      .insert(workspaceStudents)
      .values({ workspaceId, studentUserId })
      .onConflictDoUpdate({
        target: [workspaceStudents.workspaceId, workspaceStudents.studentUserId],
        set: { status: 'ACTIVE', removedAt: null },
        setWhere: sql`${workspaceStudents.status} <> 'ACTIVE'`,
      });
  }
}
