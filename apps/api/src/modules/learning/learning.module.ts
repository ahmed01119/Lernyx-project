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
import { FollowupRepository } from './infrastructure/followup.repository.js';
import { AlertRulesController, FollowupController } from './interface/followup.controller.js';

// Learning module (section 7.1, M4.4a): alert rules, alerts and the team's follow-up. Watching
// and marks are read through the content and assessment modules' signals, access through
// commerce's lookup. Support reads the help-request rule through AlertRules.
@Module({
  imports: [AdminModule, WorkspacesModule, ContentModule, AssessmentModule, IdentityModule],
  controllers: [FollowupController, AlertRulesController],
  providers: [FollowupRepository, AlertRules, FollowupService, AlertWatch, FollowupWatch],
  exports: [AlertRules],
})
export class LearningModule {}
