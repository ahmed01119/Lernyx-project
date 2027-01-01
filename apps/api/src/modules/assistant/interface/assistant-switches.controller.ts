import { Body, Controller, Get, HttpCode, HttpStatus, Param, Put } from '@nestjs/common';
import {
  type AssistantState,
  assistantStopSchema,
  assistantSwitchSchema,
  type StudentAssistantState,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { AssistantSwitchesService } from '../application/assistant-switches.service.js';

const idSchema = z.uuid('INVALID');

/** The student's assistant (M10.4a, D122): its switches. Only the owner changes them. */
@Controller('workspace')
@WorkspaceRoute()
export class AssistantSwitchesController {
  constructor(private readonly switches: AssistantSwitchesService) {}

  @Get('assistant')
  @RequirePermission('workspace.settings.view')
  async state(): Promise<{ data: AssistantState }> {
    return { data: await this.switches.state() };
  }

  @Put('assistant')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('workspace.settings.view')
  async turn(
    @Body({ schema: assistantSwitchSchema }) body: z.output<typeof assistantSwitchSchema>,
  ): Promise<void> {
    await this.switches.turn(body.enabled);
  }

  @Get('students/:id/assistant')
  @RequirePermission('students.view')
  async ofStudent(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: StudentAssistantState }> {
    return { data: await this.switches.ofStudent(id) };
  }

  @Put('students/:id/assistant')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('students.view')
  async stop(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: assistantStopSchema }) body: z.output<typeof assistantStopSchema>,
  ): Promise<void> {
    await this.switches.stop(id, body.stopped);
  }
}
