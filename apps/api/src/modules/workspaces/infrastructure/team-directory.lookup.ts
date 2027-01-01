import { Injectable } from '@nestjs/common';
import type { Permission } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import type { TeamDirectory } from '../../notifications/application/team-directory.port.js';
import { WorkspaceTeam } from '../application/workspace-team.js';
import { WorkspacesRepository } from './workspaces.repository.js';

/** Tells notifications who in the scoped workspace should hear about something (M4.2). */
@Injectable()
export class WorkspacesTeamDirectory implements TeamDirectory {
  constructor(
    private readonly repo: WorkspacesRepository,
    private readonly team: WorkspaceTeam,
  ) {}

  async usersWithPermission(tx: Tx, permission: Permission): Promise<string[]> {
    return (await this.team.holders(tx, permission)).map((m) => m.userId);
  }

  async workspace(tx: Tx, workspaceId: string) {
    const row = await this.repo.findWorkspace(tx, workspaceId);
    return row ? { slug: row.slug, name: row.name } : undefined;
  }
}
