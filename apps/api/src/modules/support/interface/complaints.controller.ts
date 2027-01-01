import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import {
  type ComplaintDetail,
  type ComplaintPlace,
  type ComplaintQueuePage,
  complaintQueueSchema,
  type ComplaintSummary,
  type FileLink,
  helpReplySchema,
  makeComplaintSchema,
} from '@edu/shared';
import { z } from 'zod';
import { AdminRoute } from '../../identity/interface/admin.guard.js';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { ComplaintsService } from '../application/complaints.service.js';
import { picture, type Upload } from './picture-upload.js';

const idSchema = z.uuid('INVALID');

/** The complaints a student or a parent sent (M6.4), for any signed-in account. */
@Controller('me/complaints')
export class MyComplaintsController {
  constructor(private readonly complaints: ComplaintsService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async mine(): Promise<{ data: ComplaintSummary[] }> {
    return { data: await this.complaints.mine() };
  }

  /** The teachers and centers this person may complain to. */
  @Get('places')
  @Header('Cache-Control', 'no-store')
  async places(): Promise<{ data: ComplaintPlace[] }> {
    return { data: await this.complaints.places() };
  }

  /** `multipart/form-data`: the fields of `makeComplaintSchema` and an optional `picture`. */
  @Post()
  @UseInterceptors(picture())
  async make(
    @Body({ schema: makeComplaintSchema }) body: z.output<typeof makeComplaintSchema>,
    @UploadedFile() file: Upload,
  ): Promise<{ data: ComplaintDetail }> {
    return { data: await this.complaints.make(body, file?.buffer) };
  }

  @Get(':id')
  @Header('Cache-Control', 'no-store')
  async detail(@Param('id', { schema: idSchema }) id: string): Promise<{ data: ComplaintDetail }> {
    return { data: await this.complaints.detail(id) };
  }

  /** `multipart/form-data`: `body` and an optional `picture`. */
  @Post(':id/replies')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(picture())
  async reply(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: helpReplySchema }) body: z.output<typeof helpReplySchema>,
    @UploadedFile() file: Upload,
  ): Promise<{ data: ComplaintDetail }> {
    return { data: await this.complaints.reply(id, body.body, file?.buffer) };
  }

  /** Takes it to Lernova (M6.4b); `multipart/form-data`: `body` and an optional `picture`. */
  @Post(':id/escalate')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(picture())
  async escalate(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: helpReplySchema }) body: z.output<typeof helpReplySchema>,
    @UploadedFile() file: Upload,
  ): Promise<{ data: ComplaintDetail }> {
    return { data: await this.complaints.escalate(id, body.body, file?.buffer) };
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  async close(@Param('id', { schema: idSchema }) id: string): Promise<{ data: ComplaintDetail }> {
    return { data: await this.complaints.close(id) };
  }

  @Get(':id/messages/:messageId/picture')
  async picture(
    @Param('id', { schema: idSchema }) id: string,
    @Param('messageId', { schema: idSchema }) messageId: string,
  ): Promise<{ data: FileLink }> {
    return { data: await this.complaints.picture(id, messageId) };
  }
}

/** The complaints a teacher or center received (M6.4). */
@Controller('workspace/complaints')
@WorkspaceRoute()
export class ComplaintDeskController {
  constructor(private readonly complaints: ComplaintsService) {}

  @Get()
  @RequirePermission('support.complaint.manage')
  async queue(
    @Query({ schema: complaintQueueSchema }) query: z.output<typeof complaintQueueSchema>,
  ): Promise<ComplaintQueuePage> {
    return this.complaints.queue(query);
  }

  @Get(':id')
  @RequirePermission('support.complaint.manage')
  async detail(@Param('id', { schema: idSchema }) id: string): Promise<{ data: ComplaintDetail }> {
    return { data: await this.complaints.teamDetail(id) };
  }

  /** `multipart/form-data`: `body` and an optional `picture`. */
  @Post(':id/replies')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('support.complaint.manage')
  @UseInterceptors(picture())
  async reply(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: helpReplySchema }) body: z.output<typeof helpReplySchema>,
    @UploadedFile() file: Upload,
  ): Promise<{ data: ComplaintDetail }> {
    return { data: await this.complaints.teamReply(id, body.body, file?.buffer) };
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('support.complaint.manage')
  async close(@Param('id', { schema: idSchema }) id: string): Promise<{ data: ComplaintDetail }> {
    return { data: await this.complaints.teamClose(id) };
  }

  @Get(':id/messages/:messageId/picture')
  @RequirePermission('support.complaint.manage')
  async picture(
    @Param('id', { schema: idSchema }) id: string,
    @Param('messageId', { schema: idSchema }) messageId: string,
  ): Promise<{ data: FileLink }> {
    return { data: await this.complaints.teamPicture(id, messageId) };
  }
}

/** Complaints taken to Lernova (M6.4b), for the Super Admin. */
@Controller('admin/complaints')
@AdminRoute()
export class AdminComplaintsController {
  constructor(private readonly complaints: ComplaintsService) {}

  @Get()
  async queue(
    @Query({ schema: complaintQueueSchema }) query: z.output<typeof complaintQueueSchema>,
  ): Promise<ComplaintQueuePage> {
    return this.complaints.platformQueue(query);
  }

  /** Complaints waiting for Lernova, for the menu. */
  @Get('summary')
  async summary(): Promise<{ data: { waiting: number } }> {
    return { data: { waiting: await this.complaints.platformWaiting() } };
  }

  @Get(':id')
  async detail(@Param('id', { schema: idSchema }) id: string): Promise<{ data: ComplaintDetail }> {
    return { data: await this.complaints.platformDetail(id) };
  }

  /** `multipart/form-data`: `body` and an optional `picture`. */
  @Post(':id/replies')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(picture())
  async reply(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: helpReplySchema }) body: z.output<typeof helpReplySchema>,
    @UploadedFile() file: Upload,
  ): Promise<{ data: ComplaintDetail }> {
    return { data: await this.complaints.platformReply(id, body.body, file?.buffer) };
  }

  @Post(':id/close')
  @HttpCode(HttpStatus.OK)
  async close(@Param('id', { schema: idSchema }) id: string): Promise<{ data: ComplaintDetail }> {
    return { data: await this.complaints.platformClose(id) };
  }

  @Get(':id/messages/:messageId/picture')
  async picture(
    @Param('id', { schema: idSchema }) id: string,
    @Param('messageId', { schema: idSchema }) messageId: string,
  ): Promise<{ data: FileLink }> {
    return { data: await this.complaints.platformPicture(id, messageId) };
  }
}
