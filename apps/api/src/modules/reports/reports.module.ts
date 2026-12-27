import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AssessmentModule } from '../assessment/assessment.module.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ReportsService } from './application/reports.service.js';
import { ReportsController } from './interface/reports.controller.js';

// Reports module (M4.5a, D95): the teacher's reports and Excel sheets, built from the figures the
// other modules export (commerce through the global access lookup, content, assessment).
@Module({
  imports: [AdminModule, WorkspacesModule, ContentModule, AssessmentModule, IdentityModule],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
