import { Body, Controller, Get, Param, Put, Query } from '@nestjs/common';
import {
  gradeAnswerSchema,
  type GradingItem,
  type GradingPage,
  gradingQuerySchema,
} from '@edu/shared';
import type { z } from 'zod';
import { idSchema } from '../../content/interface/learn.controller.js';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { GradingService } from '../application/grading.service.js';

/** Marking written answers (M3.3a), for the owner and anyone with the marking permission. */
@Controller('workspace/grading')
@WorkspaceRoute()
@RequirePermission('assessment.grade')
export class GradingController {
  constructor(private readonly grading: GradingService) {}

  @Get()
  async queue(
    @Query({ schema: gradingQuerySchema }) query: z.output<typeof gradingQuerySchema>,
  ): Promise<{ data: GradingPage }> {
    return { data: await this.grading.queue(query) };
  }

  @Put('answers/:id')
  async grade(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: gradeAnswerSchema }) body: z.output<typeof gradeAnswerSchema>,
  ): Promise<{ data: GradingItem }> {
    return { data: await this.grading.grade(id, body) };
  }
}
