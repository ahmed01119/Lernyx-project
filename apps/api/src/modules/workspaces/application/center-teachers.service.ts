import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type {
  CenterTeacher,
  InvitationSummary,
  PublicTeacherSetting,
  publicTeachersSchema,
  teacherInvitationSchema,
  TeacherDetail,
  TeacherList,
  teacherProfileSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { isUniqueViolation } from '../../../database/errors.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { SubscriptionsService } from '../../billing/application/subscriptions.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { TaxonomyRepository } from '../../taxonomy/infrastructure/taxonomy.repository.js';
import { effectivePermissions, unheldPermissions } from '../domain/access-rules.js';
import type { InvitationRow, MemberRow } from '../infrastructure/workspaces.schema.js';
import { WorkspacesRepository } from '../infrastructure/workspaces.repository.js';
import { type ActingMember, actingMember } from './acting-member.js';
import { StaffService } from './staff.service.js';
import { TEACHING_USAGE, type TaughtCourse, type TeachingUsage } from './teaching-usage.port.js';
import { WorkspaceAccessService } from './workspace-access.service.js';

type Profile = z.output<typeof teacherProfileSchema>;
type Invitation = z.output<typeof teacherInvitationSchema>;
type OnPage = z.output<typeof publicTeachersSchema>;

/**
 * A center's teachers (M5.2, D97). A teacher is a member of the center flagged as such, with the
 * subjects and grades they teach there; they hold a teacher place of the plan, not a staff one.
 * Suspending keeps the membership and its history; bringing back needs a free place again.
 */
@Injectable()
export class CenterTeachersService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: WorkspacesRepository,
    private readonly staff: StaffService,
    private readonly accounts: AccountDirectory,
    private readonly taxonomy: TaxonomyRepository,
    private readonly audit: AuditLogWriter,
    private readonly access: WorkspaceAccessService,
    private readonly subscriptions: SubscriptionsService,
    @Inject(TEACHING_USAGE) private readonly teaching: TeachingUsage,
  ) {}

  async list(): Promise<TeacherList> {
    const actor = center();
    return this.database.transaction(async (tx) => {
      const members = await this.repo.listTeachers(tx);
      const invitations = await this.repo.listOpenTeacherInvitations(tx);
      const plan = await this.subscriptions.planInForce(tx, actor.workspaceId);
      return {
        teachers: [
          ...invitations.map(fromInvitation),
          ...(await this.fromMembers(tx, members)).map(({ courses, ...t }) => ({
            ...t,
            courseCount: courses.length,
          })),
        ],
        usage: {
          used: await this.repo.countTeacherSeats(tx, actor.workspaceId),
          limit: plan.limits.maxTeachers,
        },
      };
    });
  }

  async detail(memberId: string): Promise<TeacherDetail> {
    center();
    return this.database.transaction(async (tx) => {
      const [teacher] = await this.fromMembers(tx, [await this.teacher(tx, memberId)]);
      return teacher;
    });
  }

  async invite(input: Invitation): Promise<InvitationSummary> {
    center();
    const profile = { subjectIds: input.subjectIds, gradeLevelIds: input.gradeLevelIds };
    const roleIds = await this.database.transaction(async (tx) => {
      await this.checkProfile(tx, profile);
      // The center's Teacher preset, while it exists (the owner may have deleted it).
      const role = (await this.repo.listRoles(tx)).find((r) => r.presetKey === 'TEACHER');
      return role ? [role.id] : [];
    });
    return this.staff.invite({ email: input.email, roleIds, extraPermissions: [] }, profile);
  }

  async revokeInvitation(invitationId: string): Promise<void> {
    center();
    await this.staff.revokeInvitation(invitationId, true);
  }

  async updateProfile(memberId: string, input: Profile): Promise<TeacherDetail> {
    const actor = center();
    return this.database.transaction(async (tx) => {
      const target = await this.manageable(tx, actor, memberId);
      await this.checkProfile(tx, input);
      await this.repo.setTeacherProfile(tx, target.id, input);
      await this.audit.record(tx, {
        action: 'centers.teacher.update',
        entityType: 'workspace_member',
        entityId: target.id,
        before: {
          subjectIds: target.teacherSubjectIds,
          gradeLevelIds: target.teacherGradeLevelIds,
        },
        after: input,
      });
      const [teacher] = await this.fromMembers(tx, [
        {
          ...target,
          teacherSubjectIds: input.subjectIds,
          teacherGradeLevelIds: input.gradeLevelIds,
        },
      ]);
      return teacher;
    });
  }

  /**
   * The active teachers in the order the center's page shows them (M5.4a): the set places first,
   * then the rest by when they joined. Suspended teachers never show, so they are not listed.
   */
  async onPage(): Promise<PublicTeacherSetting[]> {
    center();
    return this.database.transaction(async (tx) => this.pageOrder(tx));
  }

  /** Saves the order and the hidden teachers; ids that are not active teachers are refused. */
  async setOnPage(input: OnPage): Promise<PublicTeacherSetting[]> {
    const actor = center();
    return this.database.transaction(async (tx) => {
      const active = (await this.repo.listTeachers(tx)).filter((t) => t.status === 'ACTIVE');
      const ids = new Set(active.map((t) => t.id));
      const unknown = [...input.order, ...input.hidden].find((id) => !ids.has(id));
      if (unknown || new Set(input.order).size !== input.order.length) {
        throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
          errors: [{ field: 'order', code: 'INVALID' }],
        });
      }
      const hidden = new Set(input.hidden);
      await this.repo.setTeachersOnPage(
        tx,
        active.map((t) => {
          const at = input.order.indexOf(t.id);
          return { memberId: t.id, position: at < 0 ? null : at, hidden: hidden.has(t.id) };
        }),
      );
      await this.audit.record(tx, {
        action: 'centers.teacher.page',
        entityType: 'workspace',
        entityId: actor.workspaceId,
        after: input,
      });
      return this.pageOrder(tx);
    });
  }

  private async pageOrder(tx: Tx): Promise<PublicTeacherSetting[]> {
    const active = (await this.repo.listTeachers(tx)).filter((t) => t.status === 'ACTIVE');
    const names = await this.accounts.findMany(
      tx,
      active.map((t) => t.userId),
    );
    return sortForPage(active).map((t) => ({
      id: t.id,
      fullName: names.get(t.userId)?.fullName ?? '',
      hidden: t.publicHidden,
    }));
  }

  /** Stops the teacher's access to the center; their courses and history stay (D97). */
  async suspend(memberId: string): Promise<TeacherDetail> {
    const actor = center();
    const teacher = await this.database.transaction(async (tx) => {
      const target = await this.manageable(tx, actor, memberId);
      if (target.status !== 'ACTIVE') {
        throw new AppError('TEACHER_NOT_FOUND', HttpStatus.NOT_FOUND);
      }
      const updated = await this.repo.setTeacherSuspended(tx, target.id, true);
      await this.audit.record(tx, {
        action: 'centers.teacher.suspend',
        entityType: 'workspace_member',
        entityId: target.id,
        before: { userId: target.userId },
      });
      const [summary] = await this.fromMembers(tx, [updated]);
      return summary;
    });
    await this.access.invalidate(actor.workspaceId);
    return teacher;
  }

  /** Brings a suspended teacher back with the access they had, if the plan has a place. */
  async restore(memberId: string): Promise<TeacherDetail> {
    const actor = center();
    try {
      const teacher = await this.database.transaction(async (tx) => {
        const target = await this.manageable(tx, actor, memberId);
        if (target.status !== 'SUSPENDED') {
          throw new AppError('TEACHER_NOT_SUSPENDED', HttpStatus.CONFLICT);
        }
        await this.staff.assertTeacherSlot(
          tx,
          actor.workspaceId,
          await this.repo.countTeacherSeats(tx, actor.workspaceId),
        );
        const updated = await this.repo.setTeacherSuspended(tx, target.id, false);
        await this.audit.record(tx, {
          action: 'centers.teacher.restore',
          entityType: 'workspace_member',
          entityId: target.id,
          after: { userId: target.userId },
        });
        const [summary] = await this.fromMembers(tx, [updated]);
        return summary;
      });
      await this.access.invalidate(actor.workspaceId);
      return teacher;
    } catch (error) {
      // They joined the center again another way (as staff) meanwhile.
      if (isUniqueViolation(error)) throw new AppError('ALREADY_MEMBER', HttpStatus.CONFLICT);
      throw error;
    }
  }

  // ---- Helpers ----

  private async teacher(tx: Tx, memberId: string): Promise<MemberRow> {
    const target = await this.repo.findTeacher(tx, memberId);
    if (!target) throw new AppError('TEACHER_NOT_FOUND', HttpStatus.NOT_FOUND);
    return target;
  }

  /**
   * A teacher other than the actor whose whole access the actor holds: managing teachers never
   * widens anyone's access (D66).
   */
  private async manageable(tx: Tx, actor: ActingMember, memberId: string): Promise<MemberRow> {
    const target = await this.teacher(tx, memberId);
    if (target.id === actor.memberId) throw new AppError('PERMISSION_DENIED', HttpStatus.FORBIDDEN);
    const roleIds = (await this.repo.memberRoleIds(tx, [target.id])).get(target.id) ?? [];
    const roles = await this.repo.findRolesByIds(tx, roleIds);
    const held = effectivePermissions(
      false,
      roles.map((r) => r.permissions),
      target.extraPermissions,
    );
    const unheld = unheldPermissions(actor.permissions, held);
    if (unheld.length > 0) {
      throw new AppError('CANNOT_GRANT_UNHELD_PERMISSION', HttpStatus.FORBIDDEN, {
        extensions: { permissions: unheld },
      });
    }
    return target;
  }

  /** Subjects and grades must be active ones of the platform's list. */
  private async checkProfile(tx: Tx, profile: Profile): Promise<void> {
    const errors: { field: string; code: string }[] = [];
    for (const id of profile.subjectIds) {
      if (!(await this.taxonomy.isActiveSubject(tx, id))) {
        errors.push({ field: 'subjectIds', code: 'INVALID' });
        break;
      }
    }
    for (const id of profile.gradeLevelIds) {
      if (!(await this.taxonomy.isActiveGrade(tx, id))) {
        errors.push({ field: 'gradeLevelIds', code: 'INVALID' });
        break;
      }
    }
    if (errors.length) throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, { errors });
  }

  private async fromMembers(tx: Tx, members: MemberRow[]): Promise<TeacherDetail[]> {
    const userIds = members.map((m) => m.userId);
    const accounts = await this.accounts.findMany(tx, userIds);
    const courses = await this.teaching.coursesOf(tx, userIds);
    return members.map((m) => {
      const account = accounts.get(m.userId);
      const taught: TaughtCourse[] = courses.get(m.userId) ?? [];
      return {
        memberId: m.id,
        invitationId: null,
        userId: m.userId,
        fullName: account?.fullName ?? null,
        email: account?.email ?? null,
        status: m.status === 'SUSPENDED' ? 'SUSPENDED' : 'ACTIVE',
        subjectIds: m.teacherSubjectIds,
        gradeLevelIds: m.teacherGradeLevelIds,
        courseCount: taught.length,
        joinedAt: m.createdAt.toISOString(),
        suspendedAt: m.suspendedAt?.toISOString() ?? null,
        invitedAt: null,
        expiresAt: null,
        courses: taught,
      };
    });
  }
}

/** The acting member, in a center: teachers are a center's (M5.2). */
/** Set places first, then the rest by when they joined (listTeachers' order). */
function sortForPage<T extends { publicPosition: number | null }>(teachers: T[]): T[] {
  const placed = teachers.filter((t) => t.publicPosition !== null);
  placed.sort((a, b) => a.publicPosition! - b.publicPosition!);
  return [...placed, ...teachers.filter((t) => t.publicPosition === null)];
}

function center(): ActingMember {
  const actor = actingMember();
  if (actor.workspaceType !== 'CENTER') throw new AppError('CENTER_ONLY', HttpStatus.FORBIDDEN);
  return actor;
}

function fromInvitation(invitation: InvitationRow): CenterTeacher {
  return {
    memberId: null,
    invitationId: invitation.id,
    userId: null,
    fullName: null,
    email: invitation.email,
    status: 'INVITED',
    subjectIds: invitation.teacherSubjectIds,
    gradeLevelIds: invitation.teacherGradeLevelIds,
    courseCount: 0,
    joinedAt: null,
    suspendedAt: null,
    invitedAt: invitation.createdAt.toISOString(),
    expiresAt: invitation.expiresAt.toISOString(),
  };
}
