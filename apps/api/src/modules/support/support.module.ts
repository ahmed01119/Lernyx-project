import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AdminModule } from '../admin/admin.module.js';
import { AssessmentModule } from '../assessment/assessment.module.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { LearningModule } from '../learning/learning.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { FamilyLookupModule } from '../family/family-lookup.module.js';
import { ComplaintsService } from './application/complaints.service.js';
import {
  AdminComplaintsController,
  ComplaintDeskController,
  MyComplaintsController,
} from './interface/complaints.controller.js';
import { FAQ_DRAFTING, FaqService } from './application/faq.service.js';
import { StudentFaqs } from './application/student-faqs.js';
import { FaqRepository } from './infrastructure/faq.repository.js';
import { FaqController, StudentFaqController } from './interface/faq.controller.js';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { HelpDeskService } from './application/help-desk.service.js';
import { ReplyDraftsService } from './application/reply-drafts.service.js';
import { REPLY_WRITER } from './application/reply-writer.port.js';
import { replyWriterFromEnv } from './infrastructure/reply.writers.js';
import { ReplyDraftsController } from './interface/reply-drafts.controller.js';
import { HelpView } from './application/help-view.js';
import { HelpWatch } from './application/help-watch.js';
import { HelpWork } from './application/help-work.js';
import { HelpService } from './application/help.service.js';
import { HelpPictureStore } from './infrastructure/help-picture.store.js';
import { TicketRepository } from './infrastructure/ticket.repository.js';
import {
  AskHelpController,
  HelpDeskController,
  MyHelpController,
  SavedRepliesController,
} from './interface/help.controller.js';
import { SavedRepliesService } from './application/saved-replies.service.js';
import { SavedReplyRepository } from './infrastructure/saved-reply.repository.js';

// Support module (section 7.1, M4.3): help requests, and complaints (M6.4); platform
// support later (W10). Lessons, exams and accounts are read through their modules' exported services.
@Module({
  imports: [
    AdminModule,
    WorkspacesModule,
    ContentModule,
    AssessmentModule,
    IdentityModule,
    LearningModule,
    FamilyLookupModule,
    AiModule,
  ],
  controllers: [
    AskHelpController,
    MyHelpController,
    HelpDeskController,
    SavedRepliesController,
    ReplyDraftsController,
    FaqController,
    StudentFaqController,
    MyComplaintsController,
    ComplaintDeskController,
    AdminComplaintsController,
  ],
  providers: [
    TicketRepository,
    HelpPictureStore,
    HelpView,
    HelpService,
    HelpDeskService,
    HelpWatch,
    SavedReplyRepository,
    SavedRepliesService,
    ReplyDraftsService,
    { provide: REPLY_WRITER, inject: [ENV], useFactory: replyWriterFromEnv },
    FaqRepository,
    FaqService,
    StudentFaqs,
    { provide: FAQ_DRAFTING, inject: [ENV], useFactory: (env: Env) => env.AI_MODE !== 'off' },
    HelpWork,
    ComplaintsService,
  ],
  // The student's assistant (M10.4b) reads common questions as the student does, and passes theirs on.
  exports: [HelpWork, HelpService, StudentFaqs],
})
export class SupportModule {}
