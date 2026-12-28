import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { TaxonomyModule } from '../taxonomy/taxonomy.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { BranchesService } from './application/branches.service.js';
import { GroupsService } from './application/groups.service.js';
import { GroupRepository } from './infrastructure/group.repository.js';
import { BranchesController } from './interface/branches.controller.js';
import { GroupsController } from './interface/groups.controller.js';

// Centers module (section 7.1, M5): branches and rooms (M5.1), groups and timetables (M5.3);
// enrolment, desk payments and attendance follow. The branch repository comes from the global
// BranchLookupModule.
@Module({
  imports: [AdminModule, WorkspacesModule, BillingModule, IdentityModule, TaxonomyModule],
  controllers: [BranchesController, GroupsController],
  providers: [BranchesService, GroupsService, GroupRepository],
})
export class CentersModule {}
