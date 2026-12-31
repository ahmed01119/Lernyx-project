import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { AiModule } from '../ai/ai.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { AssistantSwitchesService } from './application/assistant-switches.service.js';
import { AssistantRepository } from './infrastructure/assistant.repository.js';
import { AssistantSwitchesController } from './interface/assistant-switches.controller.js';

// Assistant module (M10.4, D122): AI that explains a lesson to a student. So far the owner's
// switches (M10.4a); a parent's leave is the family module's, a lesson's text the content module's.
@Module({
  imports: [AdminModule, WorkspacesModule, AiModule],
  controllers: [AssistantSwitchesController],
  providers: [AssistantSwitchesService, AssistantRepository],
})
export class AssistantModule {}
