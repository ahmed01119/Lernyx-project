import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import {
  type BankPage,
  type BankQuestion,
  bankQuerySchema,
  bankQuestionSchema,
  QUESTION_IMAGE_SOURCE_MAX_BYTES,
} from '@edu/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { readLimited } from '../../public-page/interface/public-page.controller.js';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { BankService } from '../application/bank.service.js';

const idSchema = z.uuid('INVALID');

/**
 * The question bank (M9.1, D116). Copying between it and an exam is on the exams controller.
 * Adding is blocked once the plan is past its grace period (D26); the rest stays open.
 */
@Controller('workspace/questions')
@WorkspaceRoute()
@RequirePermission('assessment.question.manage')
export class BankController {
  constructor(private readonly bank: BankService) {}

  @Get()
  async list(
    @Query({ schema: bankQuerySchema }) query: z.output<typeof bankQuerySchema>,
  ): Promise<{ data: BankPage }> {
    return { data: await this.bank.list(query) };
  }

  @Post()
  @RequireActivePlan()
  async add(
    @Body({ schema: bankQuestionSchema }) body: z.output<typeof bankQuestionSchema>,
  ): Promise<{ data: BankQuestion }> {
    return { data: await this.bank.add(body) };
  }

  @Put(':id')
  async update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: bankQuestionSchema }) body: z.output<typeof bankQuestionSchema>,
  ): Promise<{ data: BankQuestion }> {
    return { data: await this.bank.update(id, body) };
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.bank.remove(id);
  }

  /** The picture's bytes as the request body (`image/jpeg`, `image/png` or `image/webp`). */
  @Put(':id/image')
  async setImage(
    @Param('id', { schema: idSchema }) id: string,
    @Req() req: Request,
  ): Promise<{ data: BankQuestion }> {
    return {
      data: await this.bank.setImage(id, await readLimited(req, QUESTION_IMAGE_SOURCE_MAX_BYTES)),
    };
  }

  @Delete(':id/image')
  async removeImage(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: BankQuestion }> {
    return { data: await this.bank.removeImage(id) };
  }
}
