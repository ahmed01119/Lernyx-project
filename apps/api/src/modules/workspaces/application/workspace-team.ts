import { Injectable } from '@nestjs/common';
import type { Permission } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import { effectivePermissions } from '../domain/access-rules.js';
import { WorkspacesRepository } from '../infrastructure/workspaces.repository.js';

/** An active member of the scoped workspace. */
export interface TeamMember {
  userId: string;
  isOwner: boolean;
}

/**
 * The team of the scoped workspace, for other modules (section 7.1): who holds a permission, the
 * owner first (the owner holds all).
 */
@Injectable()
export class WorkspaceTeam {
  constructor(private readonly repo: WorkspacesRepository) {}

  /** Everyone active on the scoped team. */
  async memberIds(tx: Tx): Promise<string[]> {
    return (await this.repo.listActiveMembers(tx)).map((m) => m.userId);
  }

  /** The user ids of the scoped center's active teachers (M5.2). */
  async activeTeacherUserIds(tx: Tx): Promise<Set<string>> {
    const teachers = await this.repo.listTeachers(tx);
    return new Set(teachers.filter((t) => t.status === 'ACTIVE').map((t) => t.userId));
  }

  /** The scoped center's active teachers with the subjects and grades they teach (M5.3). */
  async activeTeachers(
    tx: Tx,
  ): Promise<{ userId: string; subjectIds: string[]; gradeLevelIds: string[] }[]> {
    const teachers = await this.repo.listTeachers(tx);
    return teachers
      .filter((t) => t.status === 'ACTIVE')
      .map((t) => ({
        userId: t.userId,
        subjectIds: t.teacherSubjectIds,
        gradeLevelIds: t.teacherGradeLevelIds,
      }));
  }

  async holders(tx: Tx, permission: Permission): Promise<TeamMember[]> {
    const members = await this.repo.listActiveMembers(tx);
    const roleIds = await this.repo.memberRoleIds(
      tx,
      members.map((m) => m.id),
    );
    const roles = new Map((await this.repo.listRoles(tx)).map((r) => [r.id, r.permissions]));
    return members
      .filter((m) =>
        effectivePermissions(
          m.isOwner,
          (roleIds.get(m.id) ?? []).map((id) => roles.get(id) ?? []),
          m.extraPermissions,
        ).includes(permission),
      )
      .map((m) => ({ userId: m.userId, isOwner: m.isOwner }));
  }
}
