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
import { EnrollmentService } from './application/enrollment.service.js';
import { EnrollmentRepository } from './infrastructure/enrollment.repository.js';
import { WaitlistEngine } from './application/waitlist-engine.js';
import { TransfersService } from './application/transfers.service.js';
import { WaitlistService } from './application/waitlist.service.js';
import { WaitlistRepository } from './infrastructure/waitlist.repository.js';
import { EnrollmentController, MyGroupsController } from './interface/enrollment.controller.js';

// Centers module (section 7.1, M5): branches and rooms (M5.1), groups and timetables (M5.3),
// students in groups (M5.5); desk payments and attendance follow. The branch repository comes from the global
// BranchLookupModule.
@Module({
  imports: [AdminModule, WorkspacesModule, BillingModule, IdentityModule, TaxonomyModule],
  controllers: [BranchesController, GroupsController, EnrollmentController, MyGroupsController],
  providers: [
    BranchesService,
    GroupsService,
    GroupRepository,
    EnrollmentService,
    EnrollmentRepository,
    WaitlistService,
    TransfersService,
    WaitlistEngine,
    WaitlistRepository,
  ],
})
export class CentersModule {}
