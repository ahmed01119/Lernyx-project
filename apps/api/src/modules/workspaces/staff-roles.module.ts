import { Global, Module } from '@nestjs/common';
import { STAFF_ROLES_LOOKUP } from '../identity/application/staff-roles.port.js';
import { WorkspacesStaffRolesLookup } from './infrastructure/staff-roles.lookup.js';
import { TEAM_DIRECTORY } from '../notifications/application/team-directory.port.js';
import { WorkspacesTeamDirectory } from './infrastructure/team-directory.lookup.js';
import { WorkspacesRepository } from './infrastructure/workspaces.repository.js';
import { WorkspaceTeam } from './application/workspace-team.js';

/**
 * Global so IdentityModule can use the lookup without importing WorkspacesModule, which itself
 * imports IdentityModule (account directory): this keeps the module graph free of cycles. It also
 * answers notifications' team lookups (TEAM_DIRECTORY) and tells other modules who is on the team
 * (WorkspaceTeam).
 */
@Global()
@Module({
  providers: [
    WorkspacesRepository,
    WorkspaceTeam,
    { provide: STAFF_ROLES_LOOKUP, useClass: WorkspacesStaffRolesLookup },
    { provide: TEAM_DIRECTORY, useClass: WorkspacesTeamDirectory },
  ],
  exports: [WorkspacesRepository, WorkspaceTeam, STAFF_ROLES_LOOKUP, TEAM_DIRECTORY],
})
export class StaffRolesModule {}
