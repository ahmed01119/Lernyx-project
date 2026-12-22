import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { ContentModule } from '../content/content.module.js';
import { PublicPageModule } from '../public-page/public-page.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { ExamsService } from './application/exams.service.js';
import { ExamsController } from './interface/exams.controller.js';

// Assessment module (section 7.1, M3): exams now; attempts, grading and assignments follow.
// Its repository and the outline adapter come from the global ExamItemsModule.
@Module({
  imports: [AdminModule, WorkspacesModule, ContentModule, PublicPageModule],
  controllers: [ExamsController],
  providers: [ExamsService],
})
export class AssessmentModule {}
