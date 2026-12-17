import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  createUploadSchema,
  type MediaSummary,
  type MediaUrl,
  type StorageUsage,
  type UploadTicket,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { MediaService } from '../application/media.service.js';

const idSchema = z.uuid('INVALID');

/**
 * Lesson videos and files (M1.2). Uploading and removing need `content.media.upload`; playing a
 * file needs `content.course.view`. Starting an upload needs an active plan (D26).
 */
@Controller('workspace')
@WorkspaceRoute()
export class MediaController {
  constructor(private readonly media: MediaService) {}

  /** Opens an upload: the browser then sends the file in chunks to `uploadUrl`. */
  @Post('lessons/:id/media')
  @RequirePermission('content.media.upload')
  @RequireActivePlan()
  async start(
    @Param('id', { schema: idSchema }) lessonId: string,
    @Body({ schema: createUploadSchema }) body: z.output<typeof createUploadSchema>,
  ): Promise<{ data: UploadTicket }> {
    return { data: await this.media.startUpload(lessonId, body) };
  }

  // Declared before `media/:id`, which would otherwise take "usage" as an id.
  @Get('media/usage')
  @RequirePermission('content.media.upload')
  async usage(): Promise<{ data: StorageUsage }> {
    return { data: await this.media.usage() };
  }

  @Post('media/:id/complete')
  @RequirePermission('content.media.upload')
  @HttpCode(HttpStatus.OK)
  async complete(@Param('id', { schema: idSchema }) id: string): Promise<{ data: MediaSummary }> {
    return { data: await this.media.complete(id) };
  }

  @Get('media/:id/url')
  @RequirePermission('content.course.view')
  async url(@Param('id', { schema: idSchema }) id: string): Promise<{ data: MediaUrl }> {
    return { data: await this.media.url(id) };
  }

  @Delete('media/:id')
  @RequirePermission('content.media.upload')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.media.remove(id);
  }
}
