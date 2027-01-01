import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AssessmentModule } from '../assessment/assessment.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { CentersModule } from '../centers/centers.module.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { LearningModule } from '../learning/learning.module.js';
import { SupportModule } from '../support/support.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ComingUpService } from './application/coming-up.service.js';
import { DashboardService } from './application/dashboard.service.js';
import { PlatformReportsService } from './application/platform-reports.service.js';
import { ReportsService } from './application/reports.service.js';
import { ComingUpController } from './interface/coming-up.controller.js';
import { DashboardController } from './interface/dashboard.controller.js';
import { PlatformReportsController } from './interface/platform-reports.controller.js';
import { ReportsController } from './interface/reports.controller.js';

// Reports module (M4.5a, D95): the teacher's reports and Excel sheets, and the console home's
// figures and work waiting (M4.5b-1), the student's "coming up" card (M4.5b-2) and the Super Admin's platform reports (M4.5c), built from what the other modules export (commerce through
// the global access lookup, content, assessment, support, learning).
@Module({
  imports: [
    AdminModule,
    WorkspacesModule,
    ContentModule,
    AssessmentModule,
    IdentityModule,
    SupportModule,
    LearningModule,
    BillingModule,
    CentersModule,
  ],
  controllers: [
    ReportsController,
    DashboardController,
    ComingUpController,
    PlatformReportsController,
  ],
  providers: [ReportsService, DashboardService, ComingUpService, PlatformReportsService],
  // Parents (M6.1) see their child's card.
  exports: [ComingUpService],
})
export class ReportsModule {}
