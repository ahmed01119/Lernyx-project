import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AssessmentModule } from '../assessment/assessment.module.js';
import { ContentModule } from '../content/content.module.js';
import { IdentityModule } from '../identity/identity.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { HelpDeskService } from './application/help-desk.service.js';
import { HelpView } from './application/help-view.js';
import { HelpWatch } from './application/help-watch.js';
import { HelpService } from './application/help.service.js';
import { HelpPictureStore } from './infrastructure/help-picture.store.js';
import { TicketRepository } from './infrastructure/ticket.repository.js';
import {
  AskHelpController,
  HelpDeskController,
  MyHelpController,
} from './interface/help.controller.js';

// Support module (section 7.1, M4.3): help requests now; complaints and platform support later
// (M6, W10). Lessons, exams and accounts are read through their modules' exported services.
@Module({
  imports: [AdminModule, WorkspacesModule, ContentModule, AssessmentModule, IdentityModule],
  controllers: [AskHelpController, MyHelpController, HelpDeskController],
  providers: [
    TicketRepository,
    HelpPictureStore,
    HelpView,
    HelpService,
    HelpDeskService,
    HelpWatch,
  ],
})
export class SupportModule {}
