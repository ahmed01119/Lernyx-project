import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import type {
  invitationRequestSchema,
  InvitationSummary,
  memberAccessSchema,
  MemberSummary,
  PresetRoleKey,
  roleRequestSchema,
  RoleSummary,
  StaffSeats,
  WorkspaceSummary,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { MAIL_SENDER, type MailSender } from '../../../common/mail/mail-sender.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { isUniqueViolation } from '../../../database/errors.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { effectivePermissions, unheldPermissions } from '../domain/access-rules.js';
import type {
  InvitationRow,
  MemberRow,
  RoleRow,
  WorkspaceRow,
} from '../infrastructure/workspaces.schema.js';
import { WorkspacesRepository } from '../infrastructure/workspaces.repository.js';
import { type ActingMember, actingMember } from './acting-member.js';
import { toSummary } from './teacher-application.service.js';
import { WorkspaceAccessService } from './workspace-access.service.js';

type AccessInput = z.output<typeof memberAccessSchema>;
type RoleInput = z.output<typeof roleRequestSchema>;
type InvitationInput = z.output<typeof invitationRequestSchema>;
/** A center inviting a teacher (M5.2): the subjects and grades they will teach there. */
export interface TeacherInvite {
  subjectIds: string[];
  gradeLevelIds: string[];
}

const INVITATION_DAYS = 7;
const INVITATIONS_PER_DAY: RateLimit = {
  name: 'invitations-workspace',
  limit: 30,
  windowSeconds: 86_400,
};

/**
 * Staff management (D66, D67): members, roles and invitations of the acting workspace.
 * Least privilege: a member can only grant permissions they hold, and can only change or remove
 * staff whose current access they fully hold, so managing staff never widens anyone's access.
 */
@Injectable()
export class StaffService {
  private readonly logger = new Logger(StaffService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: WorkspacesRepository,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
    private readonly access: WorkspaceAccessService,
    private readonly limiter: RateLimiter,
    private readonly subscriptions: SubscriptionsService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(ENV) private readonly env: Env,
    private readonly notifier: Notifier,
  ) {}

  // ---- Members ----

  async listMembers(): Promise<MemberSummary[]> {
    return this.database.transaction(async (tx) => {
      const members = await this.repo.listActiveMembers(tx);
      return this.memberSummaries(tx, members);
    });
  }

  /** Assistant places: members and open invitations against the plan in force. */
  async seats(): Promise<StaffSeats> {
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      const plan = await this.subscriptions.planInForce(tx, actor.workspaceId);
      return {
        used: await this.repo.countStaff(tx, actor.workspaceId),
        pending: await this.repo.countOpenInvitations(tx),
        limit: plan.limits.maxAssistants,
      };
    });
  }

  async updateMemberAccess(memberId: string, input: AccessInput): Promise<MemberSummary> {
    const actor = actingMember();
    const summary = await this.database.transaction(async (tx) => {
      const target = await this.manageableMember(tx, actor, memberId);
      const before = await this.accessOf(tx, target);
      const roles = await this.existingRoles(tx, input.roleIds);
      assertHeld(actor, [...roles.flatMap((r) => r.permissions), ...input.extraPermissions]);

      await this.repo.replaceMemberRoles(tx, actor.workspaceId, target.id, input.roleIds);
      await this.repo.setExtraPermissions(tx, target.id, input.extraPermissions);
      await this.audit.record(tx, {
        action: 'workspace.member.update_access',
        entityType: 'workspace_member',
        entityId: target.id,
        before: { roleIds: before.roleIds, extraPermissions: target.extraPermissions },
        after: { roleIds: input.roleIds, extraPermissions: input.extraPermissions },
      });
      const [updated] = await this.memberSummaries(tx, [
        { ...target, extraPermissions: input.extraPermissions },
      ]);
      return updated;
    });
    await this.access.invalidate(actor.workspaceId);
    return summary;
  }

  async removeMember(memberId: string): Promise<void> {
    const actor = actingMember();
    await this.database.transaction(async (tx) => {
      const target = await this.manageableMember(tx, actor, memberId);
      await this.repo.removeMember(tx, target.id);
      await this.audit.record(tx, {
        action: 'workspace.member.remove',
        entityType: 'workspace_member',
        entityId: target.id,
        before: { userId: target.userId },
      });
    });
    await this.access.invalidate(actor.workspaceId);
  }

  // ---- Roles ----

  async listRoles(): Promise<RoleSummary[]> {
    return this.database.transaction(async (tx) => {
      const roles = await this.repo.listRoles(tx);
      const counts = await this.repo.roleMemberCounts(tx);
      return roles.map((r) => toRoleSummary(r, counts.get(r.id) ?? 0));
    });
  }

  async createRole(input: RoleInput): Promise<RoleSummary> {
    const actor = actingMember();
    assertHeld(actor, input.permissions);
    return this.withRoleNameCheck(() =>
      this.database.transaction(async (tx) => {
        const [role] = await this.repo.insertRoles(tx, [
          {
            workspaceId: actor.workspaceId,
            name: input.name,
            description: input.description ?? null,
            presetKey: null,
            permissions: input.permissions,
          },
        ]);
        await this.audit.record(tx, {
          action: 'workspace.role.create',
          entityType: 'workspace_role',
          entityId: role.id,
          after: { name: role.name, permissions: role.permissions },
        });
        return toRoleSummary(role, 0);
      }),
    );
  }

  async updateRole(roleId: string, input: RoleInput): Promise<RoleSummary> {
    const actor = actingMember();
    const summary = await this.withRoleNameCheck(() =>
      this.database.transaction(async (tx) => {
        const [role] = await this.existingRoles(tx, [roleId]);
        assertHeld(actor, [...role.permissions, ...input.permissions]);
        const updated = await this.repo.updateRole(tx, role.id, {
          name: input.name,
          description: input.description ?? null,
          permissions: input.permissions,
        });
        await this.audit.record(tx, {
          action: 'workspace.role.update',
          entityType: 'workspace_role',
          entityId: role.id,
          before: { name: role.name, permissions: role.permissions },
          after: { name: updated.name, permissions: updated.permissions },
        });
        const counts = await this.repo.roleMemberCounts(tx);
        return toRoleSummary(updated, counts.get(role.id) ?? 0);
      }),
    );
    await this.access.invalidate(actor.workspaceId);
    return summary;
  }

  async deleteRole(roleId: string): Promise<void> {
    const actor = actingMember();
    await this.database.transaction(async (tx) => {
      const [role] = await this.existingRoles(tx, [roleId]);
      assertHeld(actor, role.permissions);
      await this.repo.deleteRole(tx, role.id);
      await this.audit.record(tx, {
        action: 'workspace.role.delete',
        entityType: 'workspace_role',
        entityId: role.id,
        before: { name: role.name, permissions: role.permissions },
      });
    });
    await this.access.invalidate(actor.workspaceId);
  }

  // ---- Invitations (sent from the workspace) ----

  /**
   * Invites a member of staff, or with `teacher` a center's teacher (M5.2): a teacher gets the
   * center's Teacher preset role and holds a teacher place, not an assistant one.
   */
  async invite(input: InvitationInput, teacher?: TeacherInvite): Promise<InvitationSummary> {
    const actor = actingMember();
    const { invitation, workspace, inviterName } = await this.database.transaction(async (tx) => {
      const roles = await this.existingRoles(tx, input.roleIds);
      assertHeld(actor, [...roles.flatMap((r) => r.permissions), ...input.extraPermissions]);

      const invitee = await this.accounts.findByVerifiedEmail(tx, input.email);
      if (invitee && (await this.repo.findActiveMemberByUser(tx, actor.workspaceId, invitee.id))) {
        throw new AppError('ALREADY_MEMBER', HttpStatus.CONFLICT);
      }
      // A suspended teacher is brought back from the teachers page, not invited again.
      if (invitee && (await this.repo.findTeacherByUser(tx, actor.workspaceId, invitee.id))) {
        throw new AppError('ALREADY_MEMBER', HttpStatus.CONFLICT);
      }
      await this.limiter.hit(INVITATIONS_PER_DAY, actor.workspaceId);

      // A new invitation to the same address replaces any open one.
      await this.repo.revokePendingFor(tx, input.email);
      // Open invitations count too, so the limit cannot be passed by inviting many at once.
      if (teacher) {
        await this.assertTeacherSlot(
          tx,
          actor.workspaceId,
          await this.repo.countTeacherSeats(tx, actor.workspaceId),
        );
      } else {
        await this.assertAssistantSlot(
          tx,
          actor.workspaceId,
          await this.repo.countOpenInvitations(tx),
        );
      }
      const invitation = await this.repo.insertInvitation(tx, {
        workspaceId: actor.workspaceId,
        email: input.email,
        roleIds: input.roleIds,
        extraPermissions: input.extraPermissions,
        invitedByUserId: actor.userId,
        expiresAt: new Date(Date.now() + INVITATION_DAYS * 86_400_000),
        asTeacher: !!teacher,
        teacherSubjectIds: teacher?.subjectIds ?? [],
        teacherGradeLevelIds: teacher?.gradeLevelIds ?? [],
      });
      await this.audit.record(tx, {
        action: teacher ? 'centers.teacher.invite' : 'workspace.invitation.create',
        entityType: 'workspace_invitation',
        entityId: invitation.id,
        after: {
          email: input.email,
          roleIds: input.roleIds,
          extraPermissions: input.extraPermissions,
          ...(teacher ?? {}),
        },
      });
      const workspace = (await this.repo.findWorkspace(tx, actor.workspaceId))!;
      const inviter = await this.accounts.find(tx, actor.userId);
      // Someone who already has an account hears about it in the app too.
      if (invitee) {
        await this.notifier.notify(tx, [invitee.id], actor.workspaceId, {
          kind: 'INVITATION',
          params: { inviter: inviter?.fullName ?? '' },
          link: '/invitations',
          dedupeKey: `invitation:${invitation.id}`,
        });
      }
      return { invitation, workspace, inviterName: inviter?.fullName ?? '' };
    });

    // Sent after commit: a failed email leaves a valid invitation that can be sent again.
    await this.mail
      .send(invitationEmail(input.email, workspace, inviterName, this.env.APP_URL))
      .catch((error: unknown) =>
        this.logger.error(`Invitation email to ${input.email} failed: ${String(error)}`),
      );
    return toInvitationSummary(invitation, workspace);
  }

  async listInvitations(limit: number): Promise<InvitationSummary[]> {
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      const workspace = (await this.repo.findWorkspace(tx, actor.workspaceId))!;
      const invitations = await this.repo.listInvitations(tx, limit);
      return invitations.map((i) => toInvitationSummary(i, workspace));
    });
  }

  /** `teacher`: only a center's teacher invitation (M5.2), from the teachers page. */
  async revokeInvitation(invitationId: string, teacher = false): Promise<void> {
    await this.database.transaction(async (tx) => {
      const invitation = await this.repo.findInvitation(tx, invitationId);
      if (invitation?.status !== 'PENDING' || (teacher && !invitation.asTeacher)) {
        throw new AppError('INVITATION_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      await this.repo.setInvitationStatus(tx, invitation.id, 'REVOKED');
      await this.audit.record(tx, {
        action: 'workspace.invitation.revoke',
        entityType: 'workspace_invitation',
        entityId: invitation.id,
      });
    });
  }

  // ---- Invitations (received by the signed-in user) ----

  async myInvitations(userId: string): Promise<InvitationSummary[]> {
    const email = await this.verifiedEmailOf(userId);
    if (!email) return [];
    return this.database.transaction(
      async (tx) => {
        const rows = await this.repo.listOpenInvitationsForEmail(tx, email);
        return rows.map(({ invitation, workspace }) => toInvitationSummary(invitation, workspace));
      },
      { userId, userEmail: email },
    );
  }

  async acceptInvitation(userId: string, invitationId: string): Promise<WorkspaceSummary> {
    const email = await this.verifiedEmailOf(userId);
    if (!email) throw new AppError('INVITATION_EMAIL_MISMATCH', HttpStatus.FORBIDDEN);
    try {
      const workspace = await this.database.transaction(
        async (tx) => {
          const invitation = await this.openInvitation(tx, invitationId, email);
          // From here on, act inside the inviting workspace.
          await setWorkspaceScope(tx, invitation.workspaceId);
          const workspace = await this.repo.findWorkspace(tx, invitation.workspaceId);
          if (!workspace) throw new AppError('INVITATION_NOT_FOUND', HttpStatus.NOT_FOUND);
          if (await this.repo.findActiveMemberByUser(tx, workspace.id, userId)) {
            throw new AppError('ALREADY_MEMBER', HttpStatus.CONFLICT);
          }
          if (invitation.asTeacher) {
            // A teacher suspended here comes back by the center, not by a new invitation.
            if (await this.repo.findTeacherByUser(tx, workspace.id, userId)) {
              throw new AppError('ALREADY_MEMBER', HttpStatus.CONFLICT);
            }
            await this.assertTeacherSlot(
              tx,
              workspace.id,
              await this.repo.countActiveTeachers(tx, workspace.id),
            );
          } else {
            await this.assertAssistantSlot(tx, workspace.id, 0);
          }
          // Roles deleted since the invitation was sent are skipped.
          const roles = await this.repo.findRolesByIds(tx, invitation.roleIds);
          const member = await this.repo.insertMember(tx, {
            workspaceId: workspace.id,
            userId,
            isOwner: false,
            extraPermissions: invitation.extraPermissions,
            isTeacher: invitation.asTeacher,
            teacherSubjectIds: invitation.teacherSubjectIds,
            teacherGradeLevelIds: invitation.teacherGradeLevelIds,
          });
          await this.repo.replaceMemberRoles(
            tx,
            workspace.id,
            member.id,
            roles.map((r) => r.id),
          );
          await this.repo.setInvitationStatus(tx, invitation.id, 'ACCEPTED', userId);
          await this.audit.record(tx, {
            action: invitation.asTeacher ? 'centers.teacher.join' : 'workspace.member.join',
            entityType: 'workspace_member',
            entityId: member.id,
            after: { invitationId: invitation.id, roleIds: roles.map((r) => r.id) },
          });
          return workspace;
        },
        { userId, userEmail: email },
      );
      await this.access.invalidate(workspace.id);
      return toSummary(workspace, false);
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError('ALREADY_MEMBER', HttpStatus.CONFLICT);
      throw error;
    }
  }

  async declineInvitation(userId: string, invitationId: string): Promise<void> {
    const email = await this.verifiedEmailOf(userId);
    if (!email) throw new AppError('INVITATION_EMAIL_MISMATCH', HttpStatus.FORBIDDEN);
    await this.database.transaction(
      async (tx) => {
        const invitation = await this.openInvitation(tx, invitationId, email);
        await setWorkspaceScope(tx, invitation.workspaceId);
        await this.repo.setInvitationStatus(tx, invitation.id, 'DECLINED');
        await this.audit.record(tx, {
          action: 'workspace.invitation.decline',
          entityType: 'workspace_invitation',
          entityId: invitation.id,
        });
      },
      { userId, userEmail: email },
    );
  }

  // ---- Helpers ----

  /**
   * Throws PLAN_LIMIT_REACHED when the center's plan has no room for another teacher (M5.2).
   * `used`: the teacher places already taken.
   */
  async assertTeacherSlot(tx: Tx, workspaceId: string, used: number): Promise<void> {
    const plan = await this.subscriptions.planInForce(tx, workspaceId);
    if (used >= plan.limits.maxTeachers) {
      throw new AppError('PLAN_LIMIT_REACHED', HttpStatus.FORBIDDEN, {
        extensions: { resource: 'teachers', used, limit: plan.limits.maxTeachers },
      });
    }
  }

  /** Throws PLAN_LIMIT_REACHED when the plan has no room for another assistant. */
  private async assertAssistantSlot(tx: Tx, workspaceId: string, pending: number): Promise<void> {
    const plan = await this.subscriptions.planInForce(tx, workspaceId);
    const used = (await this.repo.countStaff(tx, workspaceId)) + pending;
    if (used >= plan.limits.maxAssistants) {
      throw new AppError('PLAN_LIMIT_REACHED', HttpStatus.FORBIDDEN, {
        extensions: { resource: 'assistants', used, limit: plan.limits.maxAssistants },
      });
    }
  }

  private async verifiedEmailOf(userId: string): Promise<string | undefined> {
    const account = await this.database.transaction((tx) => this.accounts.find(tx, userId));
    return account?.emailVerified && account.email ? account.email : undefined;
  }

  /** An invitation addressed to `email` that can still be answered. */
  private async openInvitation(tx: Tx, id: string, email: string): Promise<InvitationRow> {
    const invitation = await this.repo.findInvitation(tx, id);
    if (invitation?.email !== email || invitation.status !== 'PENDING') {
      throw new AppError('INVITATION_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    if (invitation.expiresAt.getTime() <= Date.now()) {
      throw new AppError('INVITATION_EXPIRED', HttpStatus.GONE);
    }
    return invitation;
  }

  /** A non-owner member, other than the actor, whose whole access the actor holds. */
  private async manageableMember(
    tx: Tx,
    actor: ActingMember,
    memberId: string,
  ): Promise<MemberRow> {
    const target = await this.repo.findActiveMember(tx, memberId);
    if (!target) throw new AppError('MEMBER_NOT_FOUND', HttpStatus.NOT_FOUND);
    if (target.isOwner) throw new AppError('OWNER_IMMUTABLE', HttpStatus.FORBIDDEN);
    if (target.id === actor.memberId) throw new AppError('PERMISSION_DENIED', HttpStatus.FORBIDDEN);
    assertHeld(actor, (await this.accessOf(tx, target)).permissions);
    return target;
  }

  private async accessOf(tx: Tx, member: MemberRow) {
    const roleIds = (await this.repo.memberRoleIds(tx, [member.id])).get(member.id) ?? [];
    const roles = await this.repo.findRolesByIds(tx, roleIds);
    return {
      roleIds,
      permissions: effectivePermissions(
        member.isOwner,
        roles.map((r) => r.permissions),
        member.extraPermissions,
      ),
    };
  }

  /** All the given roles of the scoped workspace, or ROLE_NOT_FOUND. */
  private async existingRoles(tx: Tx, roleIds: string[]): Promise<RoleRow[]> {
    const roles = await this.repo.findRolesByIds(tx, roleIds);
    if (roles.length !== roleIds.length) throw new AppError('ROLE_NOT_FOUND', HttpStatus.NOT_FOUND);
    return roles;
  }

  private async memberSummaries(tx: Tx, members: MemberRow[]): Promise<MemberSummary[]> {
    // One connection per transaction: queries run one after another.
    const roleIds = await this.repo.memberRoleIds(
      tx,
      members.map((m) => m.id),
    );
    const roles = await this.repo.listRoles(tx);
    const accounts = await this.accounts.findMany(
      tx,
      members.map((m) => m.userId),
    );
    const roleById = new Map(roles.map((r) => [r.id, r]));
    return members.map((m) => {
      const account = accounts.get(m.userId);
      return {
        id: m.id,
        userId: m.userId,
        fullName: account?.fullName ?? '',
        email: account?.email ?? null,
        isOwner: m.isOwner,
        isTeacher: m.isTeacher,
        roles: (roleIds.get(m.id) ?? []).flatMap((id) => {
          const role = roleById.get(id);
          return role
            ? [{ id: role.id, name: role.name, presetKey: role.presetKey as PresetRoleKey | null }]
            : [];
        }),
        extraPermissions: m.extraPermissions,
        joinedAt: m.createdAt.toISOString(),
        lastActiveAt: m.lastActiveAt?.toISOString() ?? null,
      };
    });
  }

  private async withRoleNameCheck<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
          errors: [{ field: 'name', code: 'TAKEN' }],
        });
      }
      throw error;
    }
  }
}

/** Throws unless the actor holds every one of `permissions` (D66). */
function assertHeld(actor: ActingMember, permissions: readonly string[]): void {
  const unheld = unheldPermissions(actor.permissions, permissions);
  if (unheld.length > 0) {
    throw new AppError('CANNOT_GRANT_UNHELD_PERMISSION', HttpStatus.FORBIDDEN, {
      extensions: { permissions: unheld },
    });
  }
}

function toRoleSummary(role: RoleRow, memberCount: number): RoleSummary {
  return {
    id: role.id,
    name: role.name,
    description: role.description,
    presetKey: role.presetKey as PresetRoleKey | null,
    permissions: role.permissions,
    memberCount,
  };
}

function toInvitationSummary(
  invitation: InvitationRow,
  workspace: WorkspaceRow,
): InvitationSummary {
  const expired = invitation.status === 'PENDING' && invitation.expiresAt.getTime() <= Date.now();
  return {
    id: invitation.id,
    workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
    email: invitation.email,
    status: expired ? 'EXPIRED' : invitation.status,
    roleIds: invitation.roleIds,
    extraPermissions: invitation.extraPermissions,
    expiresAt: invitation.expiresAt.toISOString(),
    createdAt: invitation.createdAt.toISOString(),
  };
}

/** Bilingual: the invitee's language is unknown until they sign in. */
function invitationEmail(to: string, workspace: WorkspaceRow, inviterName: string, appUrl: string) {
  const link = `${appUrl}/invitations`;
  return {
    to,
    subject: `دعوة للانضمام إلى ${workspace.name} | Invitation to join ${workspace.name} — Lernova`,
    text: [
      `${inviterName} دعاك للانضمام إلى فريق "${workspace.name}" على Lernova.`,
      `سجّل الدخول (أو أنشئ حسابًا) بهذا البريد ثم افتح: ${link}`,
      `الدعوة صالحة لمدة ${INVITATION_DAYS} أيام.`,
      '',
      `${inviterName} invited you to join the "${workspace.name}" team on Lernova.`,
      `Sign in (or create an account) with this email, then open: ${link}`,
      `The invitation is valid for ${INVITATION_DAYS} days.`,
    ].join('\n'),
  };
}
