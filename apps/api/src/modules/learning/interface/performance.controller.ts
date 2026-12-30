import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import { type StudentPerformance, summariesSwitchSchema, writeSummarySchema } from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { PerformanceService } from '../application/performance.service.js';

const idSchema = z.uuid('INVALID');

/** A student's performance in a course (M10.2, D120), for those who see students and marks. */
@Controller('workspace')
@WorkspaceRoute()
export class PerformanceController {
  constructor(private readonly performance: PerformanceService) {}

  @Get('students/:id/courses/:courseId/performance')
  @RequirePermission('students.view', 'assessment.result.view')
  async view(
    @Param('id', { schema: idSchema }) id: string,
    @Param('courseId', { schema: idSchema }) courseId: string,
  ): Promise<{ data: StudentPerformance }> {
    return { data: await this.performance.view(id, courseId) };
  }

  /** Waits for AI, up to a minute and a half. */
  @Post('students/:id/courses/:courseId/performance/summary')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('students.view', 'assessment.result.view')
  async write(
    @Param('id', { schema: idSchema }) id: string,
    @Param('courseId', { schema: idSchema }) courseId: string,
    @Body({ schema: writeSummarySchema }) body: z.output<typeof writeSummarySchema>,
  ): Promise<{ data: StudentPerformance }> {
    return { data: await this.performance.write(id, courseId, body.locale) };
  }

  /** The owner only. */
  @Put('student-summaries')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('students.view', 'assessment.result.view')
  async turn(
    @Body({ schema: summariesSwitchSchema }) body: z.output<typeof summariesSwitchSchema>,
  ): Promise<void> {
    await this.performance.turn(body.enabled);
  }
}
