import { Global, Module } from '@nestjs/common';
import { STAFF_ROLES_LOOKUP } from '../identity/application/staff-roles.port.js';
import { WorkspacesStaffRolesLookup } from './infrastructure/staff-roles.lookup.js';
import { WorkspacesRepository } from './infrastructure/workspaces.repository.js';

/**
 * Global so IdentityModule can use the lookup without importing WorkspacesModule, which itself
 * imports IdentityModule (account directory): this keeps the module graph free of cycles.
 */
@Global()
@Module({
  providers: [
    WorkspacesRepository,
    { provide: STAFF_ROLES_LOOKUP, useClass: WorkspacesStaffRolesLookup },
  ],
  exports: [WorkspacesRepository, STAFF_ROLES_LOOKUP],
})
export class StaffRolesModule {}
