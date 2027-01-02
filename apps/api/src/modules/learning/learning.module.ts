import { CentersLookupModule } from '../centers/centers-lookup.module.js';
import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AssessmentModule } from '../assessment/assessment.module.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AiModule } from '../ai/ai.module.js';
import { LiveModule } from '../live/live.module.js';
import { ENV } from '../../config/config.module.js';
import { PerformanceService } from './application/performance.service.js';
import { SUMMARY_WRITER } from './application/summary-writer.port.js';
import { SummaryRepository } from './infrastructure/summary.repository.js';
import { summaryWriterFromEnv } from './infrastructure/summary.writers.js';
import { PerformanceController } from './interface/performance.controller.js';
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
// student's page and private notes (M4.4b); a student's performance (M10.2). Watching
// and marks are read through the content and assessment modules' signals, access through
// commerce's lookup. Support reads the help-request rule through AlertRules.
@Module({
  imports: [
    AdminModule,
    WorkspacesModule,
    ContentModule,
    AssessmentModule,
    IdentityModule,
    AiModule,
    LiveModule,
    // Sessions of the course's center groups, in the performance facts (M5.6c).
    CentersLookupModule,
  ],
  controllers: [
    FollowupController,
    AlertRulesController,
    StudentPageController,
    PerformanceController,
  ],
  providers: [
    StudentNoteRepository,
    StudentPageService,
    SummaryRepository,
    PerformanceService,
    { provide: SUMMARY_WRITER, inject: [ENV], useFactory: summaryWriterFromEnv },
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
