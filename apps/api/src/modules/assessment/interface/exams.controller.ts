import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import {
  addFromBankSchema,
  examSettingsSchema,
  QUESTION_IMAGE_SOURCE_MAX_BYTES,
  questionOrderSchema,
  questionSchema,
  saveToBankSchema,
  type ExamDetail,
} from '@edu/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { ForgetPublicPage } from '../../public-page/application/public-page.cache.js';
import { readLimited } from '../../public-page/interface/public-page.controller.js';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { ExamsService } from '../application/exams.service.js';

const idSchema = z.uuid('INVALID');

/**
 * Exams of the active workspace's courses (M3.1). An exam is a course outline item: it is added,
 * moved, released and deleted with the outline (courses controller); here are its settings and
 * questions, with the same permissions as the outline. Adding questions is blocked once the plan
 * is past its grace period (D26); editing and removing stay open.
 */
@Controller('workspace/exams')
@WorkspaceRoute()
@UseInterceptors(ForgetPublicPage)
export class ExamsController {
  constructor(private readonly exams: ExamsService) {}

  @Get(':id')
  @RequirePermission('content.course.view')
  async get(@Param('id', { schema: idSchema }) id: string): Promise<{ data: ExamDetail }> {
    return { data: await this.exams.get(id) };
  }

  @Patch(':id')
  @RequirePermission('content.course.edit')
  async updateSettings(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: examSettingsSchema }) body: z.output<typeof examSettingsSchema>,
  ): Promise<{ data: ExamDetail }> {
    return { data: await this.exams.updateSettings(id, body) };
  }

  @Post(':id/questions')
  @RequirePermission('content.course.edit')
  @RequireActivePlan()
  async addQuestion(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: questionSchema }) body: z.output<typeof questionSchema>,
  ): Promise<{ data: ExamDetail }> {
    return { data: await this.exams.addQuestion(id, body) };
  }

  /** Copies questions of the bank into the exam (M9.1). */
  @Post(':id/questions/from-bank')
  @RequirePermission('content.course.edit', 'assessment.question.manage')
  @RequireActivePlan()
  async addFromBank(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: addFromBankSchema }) body: z.output<typeof addFromBankSchema>,
  ): Promise<{ data: ExamDetail }> {
    return { data: await this.exams.addFromBank(id, body) };
  }

  /** Keeps a copy of the exam's question in the bank (M9.1). */
  @Post(':id/questions/:questionId/bank')
  @RequirePermission('content.course.edit', 'assessment.question.manage')
  @RequireActivePlan()
  async saveToBank(
    @Param('id', { schema: idSchema }) id: string,
    @Param('questionId', { schema: idSchema }) questionId: string,
    @Body({ schema: saveToBankSchema }) body: z.output<typeof saveToBankSchema>,
  ): Promise<{ data: ExamDetail }> {
    return { data: await this.exams.saveToBank(id, questionId, body) };
  }

  @Put(':id/questions/order')
  @RequirePermission('content.course.edit')
  async reorder(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: questionOrderSchema }) body: z.output<typeof questionOrderSchema>,
  ): Promise<{ data: ExamDetail }> {
    return { data: await this.exams.reorder(id, body) };
  }

  @Put(':id/questions/:questionId')
  @RequirePermission('content.course.edit')
  async updateQuestion(
    @Param('id', { schema: idSchema }) id: string,
    @Param('questionId', { schema: idSchema }) questionId: string,
    @Body({ schema: questionSchema }) body: z.output<typeof questionSchema>,
  ): Promise<{ data: ExamDetail }> {
    return { data: await this.exams.updateQuestion(id, questionId, body) };
  }

  @Delete(':id/questions/:questionId')
  @RequirePermission('content.course.edit')
  async removeQuestion(
    @Param('id', { schema: idSchema }) id: string,
    @Param('questionId', { schema: idSchema }) questionId: string,
  ): Promise<{ data: ExamDetail }> {
    return { data: await this.exams.removeQuestion(id, questionId) };
  }

  /** The picture's bytes as the request body (`image/jpeg`, `image/png` or `image/webp`). */
  @Put(':id/questions/:questionId/image')
  @RequirePermission('content.course.edit')
  async setImage(
    @Param('id', { schema: idSchema }) id: string,
    @Param('questionId', { schema: idSchema }) questionId: string,
    @Req() req: Request,
  ): Promise<{ data: ExamDetail }> {
    const bytes = await readLimited(req, QUESTION_IMAGE_SOURCE_MAX_BYTES);
    return { data: await this.exams.setImage(id, questionId, bytes) };
  }

  @Delete(':id/questions/:questionId/image')
  @RequirePermission('content.course.edit')
  async removeImage(
    @Param('id', { schema: idSchema }) id: string,
    @Param('questionId', { schema: idSchema }) questionId: string,
  ): Promise<{ data: ExamDetail }> {
    return { data: await this.exams.removeImage(id, questionId) };
  }
}
