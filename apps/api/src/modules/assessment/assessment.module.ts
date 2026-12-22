import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { ContentModule } from '../content/content.module.js';
import { PublicPageModule } from '../public-page/public-page.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AttemptsService } from './application/attempts.service.js';
import { ExamsService } from './application/exams.service.js';
import { AttemptRepository } from './infrastructure/attempt.repository.js';
import { AttemptsController } from './interface/attempts.controller.js';
import { ExamsController } from './interface/exams.controller.js';

// Assessment module (section 7.1, M3): exams and attempts; grading and assignments follow.
// Its repository and the outline adapter come from the global ExamItemsModule.
@Module({
  imports: [AdminModule, WorkspacesModule, ContentModule, PublicPageModule],
  controllers: [ExamsController, AttemptsController],
  providers: [ExamsService, AttemptsService, AttemptRepository],
})
export class AssessmentModule {}
