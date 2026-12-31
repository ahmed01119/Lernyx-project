import { Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import { AdminModule } from '../admin/admin.module.js';
import { AiModule } from '../ai/ai.module.js';
import { AssessmentModule } from '../assessment/assessment.module.js';
import { ContentModule } from '../content/content.module.js';
import { FamilyLookupModule } from '../family/family-lookup.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { SupportModule } from '../support/support.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AssistantService } from './application/assistant.service.js';
import { AssistantSwitchesService } from './application/assistant-switches.service.js';
import { AssistantUse } from './application/assistant-use.js';
import { LESSON_EXPLAINER } from './application/lesson-explainer.port.js';
import { SafetyCases } from './application/safety-cases.js';
import { TeamConversationsService } from './application/team-conversations.service.js';
import { AssistantRepository } from './infrastructure/assistant.repository.js';
import { CaseRepository } from './infrastructure/case.repository.js';
import { ConversationRepository } from './infrastructure/conversation.repository.js';
import { explainerFromEnv } from './infrastructure/explainers.js';
import {
  LessonAssistantController,
  TeamConversationsController,
} from './interface/assistant.controller.js';
import { SafetyCasesController } from './interface/safety-cases.controller.js';
import { AssistantSwitchesController } from './interface/assistant-switches.controller.js';

// Assistant module (M10.4, D122): AI that explains a lesson to a student, its conversations and the
// owner's switches. A parent's leave is the family module's, a lesson's text the content module's.
@Module({
  imports: [
    AdminModule,
    WorkspacesModule,
    AiModule,
    IdentityModule,
    ContentModule,
    AssessmentModule,
    SupportModule,
    FamilyLookupModule,
  ],
  controllers: [
    AssistantSwitchesController,
    LessonAssistantController,
    TeamConversationsController,
    SafetyCasesController,
  ],
  providers: [
    AssistantSwitchesService,
    AssistantRepository,
    AssistantService,
    ConversationRepository,
    TeamConversationsService,
    SafetyCases,
    CaseRepository,
    AssistantUse,
    { provide: LESSON_EXPLAINER, inject: [ENV], useFactory: explainerFromEnv },
  ],
  // Parents (M10.4a) see how much their child uses it.
  exports: [AssistantUse],
})
export class AssistantModule {}
