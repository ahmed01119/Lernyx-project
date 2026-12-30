import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  UseInterceptors,
} from '@nestjs/common';
import {
  type LiveAttendance,
  type LiveDetail,
  liveHandSchema,
  liveMicSchema,
  liveRecordingEndSchema,
  type LiveRecordingTicket,
  liveSettingsSchema,
  type LiveTicket,
  type StudentLive,
} from '@edu/shared';
import type { z } from 'zod';
import { idSchema, slugSchema } from '../../content/interface/learn.controller.js';
import { ForgetPublicPage } from '../../public-page/application/public-page.cache.js';
import {
  RequireActivePlan,
  RequireAnyPermission,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { LiveRecordingsService } from '../application/live-recordings.service.js';
import { LiveService } from '../application/live.service.js';

/** Giving a class: whoever may edit the course, or was given the classes alone (D109). */
const Host = () => RequireAnyPermission('live.session.manage', 'content.course.edit');

/**
 * Live classes of the active workspace's courses (M7.1). A class is a course outline item: it is
 * added, moved, released and deleted with the outline (courses controller). Its settings
 * need the right to edit the course; giving it, `Host`.
 */
@Controller('workspace/live')
@WorkspaceRoute()
export class LiveController {
  constructor(
    private readonly live: LiveService,
    private readonly recordings: LiveRecordingsService,
  ) {}

  @Get(':id')
  @RequirePermission('content.course.view')
  async get(@Param('id', { schema: idSchema }) id: string): Promise<{ data: LiveDetail }> {
    return { data: await this.live.get(id) };
  }

  @Patch(':id')
  @RequirePermission('content.course.edit')
  @UseInterceptors(ForgetPublicPage)
  async update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: liveSettingsSchema }) body: z.output<typeof liveSettingsSchema>,
  ): Promise<{ data: LiveDetail }> {
    return { data: await this.live.updateSettings(id, body) };
  }

  @Post(':id/start')
  @HttpCode(HttpStatus.OK)
  @Host()
  async start(@Param('id', { schema: idSchema }) id: string): Promise<{ data: LiveDetail }> {
    return { data: await this.live.start(id) };
  }

  @Post(':id/end')
  @HttpCode(HttpStatus.OK)
  @Host()
  async end(@Param('id', { schema: idSchema }) id: string): Promise<{ data: LiveDetail }> {
    return { data: await this.live.end(id) };
  }

  @Post(':id/join')
  @HttpCode(HttpStatus.OK)
  @Host()
  async join(@Param('id', { schema: idSchema }) id: string): Promise<{ data: LiveTicket }> {
    return { data: await this.live.hostTicket(id) };
  }

  /** Begins a recording from this host's browser (M7.3); it sends the video as it goes. */
  @Post(':id/recordings')
  @Host()
  @RequireActivePlan()
  async record(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: LiveRecordingTicket }> {
    return { data: await this.recordings.start(id) };
  }

  @Post(':id/recordings/:recordingId/finish')
  @HttpCode(HttpStatus.OK)
  @Host()
  async finishRecording(
    @Param('id', { schema: idSchema }) id: string,
    @Param('recordingId', { schema: idSchema }) recordingId: string,
    @Body({ schema: liveRecordingEndSchema }) body: z.output<typeof liveRecordingEndSchema>,
  ): Promise<{ data: LiveDetail }> {
    await this.recordings.finish(id, recordingId, body.sizeBytes);
    return { data: await this.live.get(id) };
  }

  /** Who came (M7.2): names and time spent, for those who follow the students' progress. */
  @Get(':id/attendance')
  @RequirePermission('students.progress.view')
  async attendance(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: LiveAttendance }> {
    return { data: await this.live.attendance(id) };
  }

  @Put(':id/students/:userId/mic')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Host()
  async mic(
    @Param('id', { schema: idSchema }) id: string,
    @Param('userId', { schema: idSchema }) userId: string,
    @Body({ schema: liveMicSchema }) body: z.output<typeof liveMicSchema>,
  ): Promise<void> {
    await this.live.setSpeaker(id, userId, body.allowed);
  }
}

/** A student's live classes with one teacher (M7.1); the teacher's address names the workspace. */
@Controller('learn/t/:slug/live')
export class StudentLiveController {
  constructor(private readonly live: LiveService) {}

  @Get(':id')
  async page(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: StudentLive }> {
    return { data: await this.live.page(slug, id) };
  }

  @Post(':id/join')
  @HttpCode(HttpStatus.OK)
  async join(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: LiveTicket }> {
    return { data: await this.live.studentTicket(slug, id) };
  }

  @Put(':id/hand')
  @HttpCode(HttpStatus.NO_CONTENT)
  async hand(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: liveHandSchema }) body: z.output<typeof liveHandSchema>,
  ): Promise<void> {
    await this.live.setHand(slug, id, body.up);
  }
}
