import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { WORKSPACE_LIFECYCLE } from '../workspaces/application/workspace-lifecycle.port.js';
import { BillingFigures } from './application/billing-figures.js';
import { PlansService } from './application/plans.service.js';
import { SubscriptionsService } from './application/subscriptions.service.js';
import { BillingRepository } from './infrastructure/billing.repository.js';
import { AdminPlansController } from './interface/admin-plans.controller.js';

// Platform billing (section 7.1): plans, workspace subscriptions, manual payments.
// It does not depend on the workspaces module; workspaces uses it for limits and the trial.
@Module({
  imports: [AdminModule, IdentityModule],
  controllers: [AdminPlansController],
  providers: [
    BillingRepository,
    BillingFigures,
    PlansService,
    SubscriptionsService,
    { provide: WORKSPACE_LIFECYCLE, useExisting: SubscriptionsService },
  ],
  exports: [SubscriptionsService, BillingFigures, WORKSPACE_LIFECYCLE],
})
export class BillingModule {}
