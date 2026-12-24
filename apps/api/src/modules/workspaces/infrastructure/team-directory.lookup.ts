import { Injectable } from '@nestjs/common';
import type { Permission } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import type { TeamDirectory } from '../../notifications/application/team-directory.port.js';
import { effectivePermissions } from '../domain/access-rules.js';
import { WorkspacesRepository } from './workspaces.repository.js';

/** Tells notifications who in the scoped workspace should hear about something (M4.2). */
@Injectable()
export class WorkspacesTeamDirectory implements TeamDirectory {
  constructor(private readonly repo: WorkspacesRepository) {}

  async usersWithPermission(tx: Tx, permission: Permission): Promise<string[]> {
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
      .map((m) => m.userId);
  }

  async workspace(tx: Tx, workspaceId: string) {
    const row = await this.repo.findWorkspace(tx, workspaceId);
    return row ? { slug: row.slug, name: row.name } : undefined;
  }
}
