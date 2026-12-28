import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { BranchesService } from './application/branches.service.js';
import { BranchesController } from './interface/branches.controller.js';

// Centers module (section 7.1, M5): branches and rooms now; groups, schedules, enrolment and
// attendance follow (M5.2–M5.8). The repository comes from the global BranchLookupModule.
@Module({
  imports: [AdminModule, WorkspacesModule, BillingModule],
  controllers: [BranchesController],
  providers: [BranchesService],
})
export class CentersModule {}
