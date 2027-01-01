import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import { type ReplyDraft, type ReplyDraftsState, replyDraftsSwitchSchema } from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { ReplyDraftsService } from '../application/reply-drafts.service.js';

/** Answers to help requests drafted with AI (M10.3b, D121), for those who may answer them. */
@Controller('workspace/reply-drafts')
@WorkspaceRoute()
@RequirePermission('support.ticket.reply')
export class ReplyDraftsController {
  constructor(private readonly drafts: ReplyDraftsService) {}

  @Get()
  async state(): Promise<{ data: ReplyDraftsState }> {
    return { data: await this.drafts.state() };
  }

  /** The owner only. */
  @Put('switch')
  @HttpCode(HttpStatus.NO_CONTENT)
  async turn(
    @Body({ schema: replyDraftsSwitchSchema }) body: z.output<typeof replyDraftsSwitchSchema>,
  ): Promise<void> {
    await this.drafts.turn(body.enabled);
  }

  /** For this help request. Waits for AI, up to a minute and a half. */
  @Post(':ticketId')
  @HttpCode(HttpStatus.OK)
  async write(
    @Param('ticketId', { schema: z.uuid('INVALID') }) ticketId: string,
  ): Promise<{ data: ReplyDraft }> {
    return { data: await this.drafts.write(ticketId) };
  }
}
