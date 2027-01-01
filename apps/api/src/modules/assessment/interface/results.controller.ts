import { Controller, Get, Param } from '@nestjs/common';
import type { ExamResults, MyResult, StudentExamMark } from '@edu/shared';
import { idSchema } from '../../content/interface/learn.controller.js';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { ResultsService } from '../application/results.service.js';

/** Results for the team (M3.3b): per exam, and per student. */
@Controller('workspace/results')
@WorkspaceRoute()
@RequirePermission('assessment.result.view')
export class ResultsController {
  constructor(private readonly results: ResultsService) {}

  @Get('exams/:id')
  async exam(@Param('id', { schema: idSchema }) id: string): Promise<{ data: ExamResults }> {
    return { data: await this.results.exam(id) };
  }

  @Get('students/:id')
  async student(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: StudentExamMark[] }> {
    return { data: await this.results.student(id) };
  }
}

/** "My results" (M3.3b): the signed-in student's marks with every teacher. */
@Controller('learn/results')
export class MyResultsController {
  constructor(private readonly results: ResultsService) {}

  @Get()
  async mine(): Promise<{ data: MyResult[] }> {
    return { data: await this.results.mine() };
  }
}
