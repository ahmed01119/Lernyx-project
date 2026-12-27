import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AssessmentModule } from '../assessment/assessment.module.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AlertRules } from './application/alert-rules.js';
import { AlertWatch } from './application/alert-watch.js';
import { FollowupWatch } from './application/followup-watch.js';
import { FollowupService } from './application/followup.service.js';
import { FollowupWork } from './application/followup-work.js';
import { FollowupRepository } from './infrastructure/followup.repository.js';
import { StudentPageService } from './application/student-page.service.js';
import { StudentNoteRepository } from './infrastructure/student-note.repository.js';
import { StudentPageController } from './interface/student-page.controller.js';
import { AlertRulesController, FollowupController } from './interface/followup.controller.js';

// Learning module (section 7.1, M4.4): alert rules, alerts and the team's follow-up; the
// student's page and private notes (M4.4b). Watching
// and marks are read through the content and assessment modules' signals, access through
// commerce's lookup. Support reads the help-request rule through AlertRules.
@Module({
  imports: [AdminModule, WorkspacesModule, ContentModule, AssessmentModule, IdentityModule],
  controllers: [FollowupController, AlertRulesController, StudentPageController],
  providers: [
    StudentNoteRepository,
    StudentPageService,
    FollowupRepository,
    AlertRules,
    FollowupService,
    AlertWatch,
    FollowupWatch,
    FollowupWork,
  ],
  exports: [AlertRules, FollowupWork],
})
export class LearningModule {}
