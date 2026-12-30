import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AssessmentModule } from '../assessment/assessment.module.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { ChildPageService } from './application/child-page.service.js';
import { ChildWeekService } from './application/child-week.service.js';
import { FamilyService } from './application/family.service.js';
import { FamilyRepository } from './infrastructure/family.repository.js';
import { FamilyController } from './interface/family.controller.js';

// Family module (M6, D107): parents linked to students by a code, the child's page and week, built
// from what content, assessment, commerce (global lookup) and reports export.
@Module({
  imports: [AdminModule, IdentityModule, ContentModule, AssessmentModule, ReportsModule],
  controllers: [FamilyController],
  providers: [FamilyService, FamilyRepository, ChildPageService, ChildWeekService],
})
export class FamilyModule {}
