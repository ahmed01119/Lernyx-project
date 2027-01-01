import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  askAssistantSchema,
  assistantQueueSchema,
  type LessonAssistant,
  reportAssistantSchema,
  type TeamConversation,
  type TeamConversationPage,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { AssistantService } from '../application/assistant.service.js';
import { TeamConversationsService } from '../application/team-conversations.service.js';

const idSchema = z.uuid('INVALID');
const slugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-]+$/i, 'INVALID');

/** The student's assistant on a lesson they may open (M10.4b, D122). */
@Controller('learn/t/:slug/lessons/:lessonId/assistant')
export class LessonAssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Get()
  async read(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('lessonId', { schema: idSchema }) lessonId: string,
  ): Promise<{ data: LessonAssistant }> {
    return { data: await this.assistant.read(slug, lessonId) };
  }

  /** Answers with the conversation as it stands after the question. */
  @Post('questions')
  @HttpCode(HttpStatus.OK)
  async ask(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('lessonId', { schema: idSchema }) lessonId: string,
    @Body({ schema: askAssistantSchema }) body: z.output<typeof askAssistantSchema>,
  ): Promise<{ data: LessonAssistant }> {
    return { data: await this.assistant.ask(slug, lessonId, body) };
  }

  @Post('questions/:id/report')
  @HttpCode(HttpStatus.NO_CONTENT)
  async report(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('lessonId', { schema: idSchema }) lessonId: string,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: reportAssistantSchema }) body: z.output<typeof reportAssistantSchema>,
  ): Promise<void> {
    await this.assistant.report(slug, lessonId, id, body.report);
  }

  /** Passes the question to the team as a help request (M4.3). */
  @Post('questions/:id/pass')
  @HttpCode(HttpStatus.OK)
  async pass(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('lessonId', { schema: idSchema }) lessonId: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: { ticketId: string } }> {
    return { data: await this.assistant.pass(slug, lessonId, id) };
  }
}

/** The conversations of a workspace's students, for the owner and whoever answers students. */
@Controller('workspace/assistant/conversations')
@WorkspaceRoute()
export class TeamConversationsController {
  constructor(private readonly conversations: TeamConversationsService) {}

  @Get()
  @RequirePermission('support.ticket.reply')
  async list(
    @Query({ schema: assistantQueueSchema }) query: z.output<typeof assistantQueueSchema>,
  ): Promise<{ data: TeamConversationPage }> {
    return { data: await this.conversations.list(query) };
  }

  @Get(':id')
  @RequirePermission('support.ticket.reply')
  async detail(@Param('id', { schema: idSchema }) id: string): Promise<{ data: TeamConversation }> {
    return { data: await this.conversations.detail(id) };
  }
}
