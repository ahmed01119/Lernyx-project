import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { type ExtraAttempt, extraAttemptSchema } from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { ExtraAttemptsService } from '../application/extra-attempts.service.js';

const idSchema = z.uuid('INVALID');

/**
 * Extra attempts for one student (M4.4b, D94): given with `assessment.attempt.grant`, listed on
 * the student's page with `students.view`.
 */
@Controller('workspace')
@WorkspaceRoute()
export class ExtraAttemptsController {
  constructor(private readonly extras: ExtraAttemptsService) {}

  @Post('exams/:id/extra-attempts')
  @RequirePermission('assessment.attempt.grant')
  async grant(
    @Param('id', { schema: idSchema }) examId: string,
    @Body({ schema: extraAttemptSchema }) body: z.output<typeof extraAttemptSchema>,
  ): Promise<{ data: ExtraAttempt }> {
    return { data: await this.extras.grant(examId, body) };
  }

  @Get('students/:id/extra-attempts')
  @RequirePermission('students.view')
  async ofStudent(
    @Param('id', { schema: idSchema }) studentId: string,
  ): Promise<{ data: ExtraAttempt[] }> {
    return { data: await this.extras.ofStudent(studentId) };
  }
}
