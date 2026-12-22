import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { PublicPageModule } from '../public-page/public-page.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AttemptsService } from './application/attempts.service.js';
import { ExamsService } from './application/exams.service.js';
import { GradingService } from './application/grading.service.js';
import { GradingRepository } from './infrastructure/grading.repository.js';
import { GradingController } from './interface/grading.controller.js';
import { AttemptRepository } from './infrastructure/attempt.repository.js';
import { AttemptsController } from './interface/attempts.controller.js';
import { ExamsController } from './interface/exams.controller.js';

// Assessment module (section 7.1, M3): exams, attempts and marking; results and assignments follow.
// Its repository and the outline adapter come from the global ExamItemsModule.
@Module({
  imports: [AdminModule, WorkspacesModule, ContentModule, PublicPageModule, IdentityModule],
  controllers: [ExamsController, AttemptsController, GradingController],
  providers: [ExamsService, AttemptsService, AttemptRepository, GradingService, GradingRepository],
})
export class AssessmentModule {}
