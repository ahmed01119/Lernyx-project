import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import {
  type BankQuestion,
  bankQuestionSchema,
  type DraftedQuestions,
  draftQuestionsSchema,
  type QuestionDrafts,
  questionDraftsSwitchSchema,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { QuestionDraftsService } from '../application/question-drafts.service.js';

const idSchema = z.uuid('INVALID');

/** Questions drafted with AI for the bank (M10.3a, D121), for those who manage the bank. */
@Controller('workspace/question-drafts')
@WorkspaceRoute()
@RequirePermission('assessment.question.manage')
export class QuestionDraftsController {
  constructor(private readonly drafts: QuestionDraftsService) {}

  @Get()
  async list(): Promise<{ data: QuestionDrafts }> {
    return { data: await this.drafts.list() };
  }

  /** Waits for AI, up to four minutes. */
  @Post()
  @HttpCode(HttpStatus.OK)
  @RequireActivePlan()
  async write(
    @Body({ schema: draftQuestionsSchema }) body: z.output<typeof draftQuestionsSchema>,
  ): Promise<{ data: DraftedQuestions }> {
    return { data: await this.drafts.write(body) };
  }

  /** The draft as read and edited goes in the bank. */
  @Post(':id/accept')
  @RequireActivePlan()
  async accept(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: bankQuestionSchema }) body: z.output<typeof bankQuestionSchema>,
  ): Promise<{ data: BankQuestion }> {
    return { data: await this.drafts.accept(id, body) };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async dismiss(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.drafts.dismiss(id);
  }

  /** The owner only. */
  @Put('switch')
  @HttpCode(HttpStatus.NO_CONTENT)
  async turn(
    @Body({ schema: questionDraftsSwitchSchema }) body: z.output<typeof questionDraftsSwitchSchema>,
  ): Promise<void> {
    await this.drafts.turn(body.enabled);
  }
}
