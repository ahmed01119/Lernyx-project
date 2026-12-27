import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  askHelpSchema,
  type FileLink,
  helpAssignSchema,
  helpEscalateSchema,
  helpNoteSchema,
  type HelpTeamMember,
  helpQueueSchema,
  type HelpQueuePage,
  helpReplySchema,
  type HelpRequestDetail,
  type HelpRequestSummary,
  type SavedReply,
  savedReplySchema,
  type HelpUpdates,
  helpUpdatesSchema,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { HelpDeskService } from '../application/help-desk.service.js';
import { HelpService } from '../application/help.service.js';
import { SavedRepliesService } from '../application/saved-replies.service.js';

const idSchema = z.uuid('INVALID');
const slugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-]+$/i, 'INVALID');

// Read to the end up to this size, so the browser gets a clear answer instead of a cut connection;
// the service holds pictures to HELP_LIMITS.pictureBytes.
const UPLOAD_CUT_BYTES = 8 * 1024 * 1024;
const picture = () =>
  FileInterceptor('picture', {
    limits: { fileSize: UPLOAD_CUT_BYTES, files: 1, fields: 6, fieldSize: 16 * 1024 },
  });

type Upload = { buffer: Buffer } | undefined;

/** Asking a teacher for help (M4.3); the teacher's address names the workspace. */
@Controller('learn/t/:slug/help')
export class AskHelpController {
  constructor(private readonly help: HelpService) {}

  /** `multipart/form-data`: the fields of `askHelpSchema` and an optional `picture`. */
  @Post()
  @UseInterceptors(picture())
  async ask(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Body({ schema: askHelpSchema }) body: z.output<typeof askHelpSchema>,
    @UploadedFile() file: Upload,
  ): Promise<{ data: HelpRequestDetail }> {
    return { data: await this.help.ask(slug, body, file?.buffer) };
  }
}

/** The student's own requests with every teacher (M4.3). */
@Controller('me/help')
export class MyHelpController {
  constructor(private readonly help: HelpService) {}

  @Get()
  async mine(): Promise<{ data: HelpRequestSummary[] }> {
    return { data: await this.help.mine() };
  }

  @Get(':id')
  async detail(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: HelpRequestDetail }> {
    return { data: await this.help.detail(id) };
  }

  /** Asked every few seconds while the conversation is open. */
  @Get(':id/updates')
  async updates(
    @Param('id', { schema: idSchema }) id: string,
    @Query({ schema: helpUpdatesSchema }) query: z.output<typeof helpUpdatesSchema>,
  ): Promise<{ data: HelpUpdates }> {
    return { data: await this.help.updates(id, { messages: query.after, events: query.events }) };
  }

  /** `multipart/form-data`: `body` and an optional `picture`. */
  @Post(':id/replies')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(picture())
  async reply(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: helpReplySchema }) body: z.output<typeof helpReplySchema>,
    @UploadedFile() file: Upload,
  ): Promise<{ data: HelpRequestDetail }> {
    return { data: await this.help.reply(id, body.body, file?.buffer) };
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  async close(@Param('id', { schema: idSchema }) id: string): Promise<{ data: HelpRequestDetail }> {
    return { data: await this.help.close(id) };
  }

  @Get(':id/messages/:messageId/picture')
  async picture(
    @Param('id', { schema: idSchema }) id: string,
    @Param('messageId', { schema: idSchema }) messageId: string,
  ): Promise<{ data: FileLink }> {
    return { data: await this.help.picture(id, messageId) };
  }
}

/**
 * The team's help requests (M4.3): seeing them needs `support.ticket.view`, answering
 * `support.ticket.reply` and closing `support.ticket.close`.
 */
@Controller('workspace/help')
@WorkspaceRoute()
export class HelpDeskController {
  constructor(private readonly desk: HelpDeskService) {}

  @Get()
  @RequirePermission('support.ticket.view')
  async queue(
    @Query({ schema: helpQueueSchema }) query: z.output<typeof helpQueueSchema>,
  ): Promise<HelpQueuePage> {
    return this.desk.queue(query);
  }

  /** Asked on moving between pages: a count only. */
  @Get('summary')
  @RequirePermission('support.ticket.view')
  async summary(): Promise<{ data: { waiting: number } }> {
    return { data: { waiting: await this.desk.waiting() } };
  }

  @Get('courses')
  @RequirePermission('support.ticket.view')
  async courses(): Promise<{ data: { id: string; title: string }[] }> {
    return { data: await this.desk.courses() };
  }

  /** Members a request can be given to. */
  @Get('members')
  @RequirePermission('support.ticket.view')
  async members(): Promise<{ data: HelpTeamMember[] }> {
    return { data: await this.desk.members() };
  }

  /** A student's requests with this teacher, for the student's page (M4.4b). */
  @Get('students/:id')
  @RequirePermission('support.ticket.view')
  async ofStudent(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: HelpRequestSummary[] }> {
    return { data: await this.desk.ofStudent(id) };
  }

  @Get(':id')
  @RequirePermission('support.ticket.view')
  async detail(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: HelpRequestDetail }> {
    return { data: await this.desk.detail(id) };
  }

  /** Asked every few seconds while the conversation is open. */
  @Get(':id/updates')
  @RequirePermission('support.ticket.view')
  async updates(
    @Param('id', { schema: idSchema }) id: string,
    @Query({ schema: helpUpdatesSchema }) query: z.output<typeof helpUpdatesSchema>,
  ): Promise<{ data: HelpUpdates }> {
    return { data: await this.desk.updates(id, { messages: query.after, events: query.events }) };
  }

  /** `multipart/form-data`: `body` and an optional `picture`. */
  @Post(':id/replies')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('support.ticket.reply')
  @UseInterceptors(picture())
  async reply(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: helpReplySchema }) body: z.output<typeof helpReplySchema>,
    @UploadedFile() file: Upload,
  ): Promise<{ data: HelpRequestDetail }> {
    return { data: await this.desk.reply(id, body.body, file?.buffer) };
  }

  /** The member takes the request (from another member only with `support.ticket.assign`). */
  @Post(':id/claim')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('support.ticket.reply')
  async claim(@Param('id', { schema: idSchema }) id: string): Promise<{ data: HelpRequestDetail }> {
    return { data: await this.desk.claim(id) };
  }

  @Post(':id/assign')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('support.ticket.assign')
  async assign(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: helpAssignSchema }) body: z.output<typeof helpAssignSchema>,
  ): Promise<{ data: HelpRequestDetail }> {
    return { data: await this.desk.assign(id, body.userId) };
  }

  /** The student's other requests with this teacher. */
  @Get(':id/others')
  @RequirePermission('support.ticket.view')
  async others(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: HelpRequestSummary[] }> {
    return { data: await this.desk.others(id) };
  }

  /** Hands the request over to the teacher. */
  @Post(':id/escalate')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('support.ticket.reply')
  async escalate(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: helpEscalateSchema }) body: z.output<typeof helpEscalateSchema>,
  ): Promise<{ data: HelpRequestDetail }> {
    return { data: await this.desk.escalate(id, body.note || undefined) };
  }

  /** A note for the team only. */
  @Post(':id/notes')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('support.ticket.reply')
  async note(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: helpNoteSchema }) body: z.output<typeof helpNoteSchema>,
  ): Promise<{ data: HelpRequestDetail }> {
    return { data: await this.desk.note(id, body.body) };
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('support.ticket.close')
  async close(@Param('id', { schema: idSchema }) id: string): Promise<{ data: HelpRequestDetail }> {
    return { data: await this.desk.close(id) };
  }

  @Get(':id/messages/:messageId/picture')
  @RequirePermission('support.ticket.view')
  async picture(
    @Param('id', { schema: idSchema }) id: string,
    @Param('messageId', { schema: idSchema }) messageId: string,
  ): Promise<{ data: FileLink }> {
    return { data: await this.desk.picture(id, messageId) };
  }
}

/**
 * The team's saved replies (M4.3b-2, D93): read by the team, kept by the teacher and holders of
 * `support.ticket.assign`.
 */
@Controller('workspace/saved-replies')
@WorkspaceRoute()
export class SavedRepliesController {
  constructor(private readonly replies: SavedRepliesService) {}

  @Get()
  @RequirePermission('support.ticket.view')
  async list(): Promise<{ data: SavedReply[] }> {
    return { data: await this.replies.list() };
  }

  @Post()
  @RequirePermission('support.ticket.assign')
  async create(
    @Body({ schema: savedReplySchema }) body: z.output<typeof savedReplySchema>,
  ): Promise<{ data: SavedReply }> {
    return { data: await this.replies.create(body) };
  }

  @Patch(':id')
  @RequirePermission('support.ticket.assign')
  async update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: savedReplySchema }) body: z.output<typeof savedReplySchema>,
  ): Promise<{ data: SavedReply }> {
    return { data: await this.replies.update(id, body) };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('support.ticket.assign')
  async remove(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.replies.remove(id);
  }
}
