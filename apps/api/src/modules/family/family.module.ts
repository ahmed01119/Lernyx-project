import { Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import { AdminModule } from '../admin/admin.module.js';
import { AiModule } from '../ai/ai.module.js';
import { AssistantModule } from '../assistant/assistant.module.js';
import { AssessmentModule } from '../assessment/assessment.module.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { CentersLookupModule } from '../centers/centers-lookup.module.js';
import { FamilyLookupModule } from './family-lookup.module.js';
import { AssistantConsentService } from './application/assistant-consent.service.js';
import { ChildPageService } from './application/child-page.service.js';
import { ChildWeekService } from './application/child-week.service.js';
import { FamilyService } from './application/family.service.js';
import { WeekMessageSettingsService } from './application/week-message-settings.js';
import { WEEK_SENDER } from './application/week-sender.port.js';
import { WeekSummary } from './application/week-summary.js';
import { AssistantConsentRepository } from './infrastructure/assistant-consent.repository.js';
import { FamilyRepository } from './infrastructure/family.repository.js';
import { WeekMessageRepository } from './infrastructure/week-message.repository.js';
import { weekSenderFromEnv } from './infrastructure/week.senders.js';
import { FamilyController } from './interface/family.controller.js';

// Family module (M6, D107): parents linked to students by a code, the child's page and week, built
// from what content, assessment, commerce (global lookup) and reports export.
@Module({
  imports: [
    AdminModule,
    IdentityModule,
    ContentModule,
    AssessmentModule,
    ReportsModule,
    AiModule,
    FamilyLookupModule,
    // A child's attendance at centers (M5.6c).
    CentersLookupModule,
    // How much a child uses the assistant (M10.4b).
    AssistantModule,
  ],
  controllers: [FamilyController],
  providers: [
    FamilyService,
    FamilyRepository,
    ChildPageService,
    ChildWeekService,
    WeekSummary,
    // A parent's leave for the student's assistant (M10.4a).
    AssistantConsentService,
    AssistantConsentRepository,
    // The summary on WhatsApp (M6.3): the parent's choice here, the sending in the worker.
    WeekMessageSettingsService,
    WeekMessageRepository,
    { provide: WEEK_SENDER, inject: [ENV], useFactory: weekSenderFromEnv },
  ],
})
export class FamilyModule {}
