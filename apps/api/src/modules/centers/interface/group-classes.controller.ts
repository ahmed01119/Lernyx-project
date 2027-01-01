import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import {
  type GroupLiveDetail,
  type LiveAttendance,
  liveHandSchema,
  liveMicSchema,
  type LiveTicket,
  type StudentGroupLive,
} from '@edu/shared';
import type { z } from 'zod';
import { idSchema, slugSchema } from '../../content/interface/learn.controller.js';
import { WorkspaceRoute } from '../../workspaces/interface/workspace-route.decorator.js';
import { GroupClassesService } from '../application/group-classes.service.js';

/**
 * A center group's session given online (M7.4). Who may give it depends on whose group it is, so
 * the service checks: see `GroupClassesService`.
 */
@Controller('workspace/group-sessions')
@WorkspaceRoute()
export class GroupClassesController {
  constructor(private readonly classes: GroupClassesService) {}

  @Get(':id')
  async get(@Param('id', { schema: idSchema }) id: string): Promise<{ data: GroupLiveDetail }> {
    return { data: await this.classes.get(id) };
  }

  @Post(':id/start')
  @HttpCode(HttpStatus.OK)
  async start(@Param('id', { schema: idSchema }) id: string): Promise<{ data: GroupLiveDetail }> {
    return { data: await this.classes.start(id) };
  }

  @Post(':id/end')
  @HttpCode(HttpStatus.OK)
  async end(@Param('id', { schema: idSchema }) id: string): Promise<{ data: GroupLiveDetail }> {
    return { data: await this.classes.end(id) };
  }

  @Post(':id/join')
  @HttpCode(HttpStatus.OK)
  async join(@Param('id', { schema: idSchema }) id: string): Promise<{ data: LiveTicket }> {
    return { data: await this.classes.hostTicket(id) };
  }

  @Get(':id/attendance')
  async attendance(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: LiveAttendance }> {
    return { data: await this.classes.attendance(id) };
  }

  @Put(':id/students/:userId/mic')
  @HttpCode(HttpStatus.NO_CONTENT)
  async mic(
    @Param('id', { schema: idSchema }) id: string,
    @Param('userId', { schema: idSchema }) userId: string,
    @Body({ schema: liveMicSchema }) body: z.output<typeof liveMicSchema>,
  ): Promise<void> {
    await this.classes.setSpeaker(id, userId, body.allowed);
  }
}

/** A student's group and its online room (M7.4); the center's address names the workspace. */
@Controller('learn/t/:slug/groups/:groupId/live')
export class StudentGroupClassesController {
  constructor(private readonly classes: GroupClassesService) {}

  @Get()
  async page(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('groupId', { schema: idSchema }) groupId: string,
  ): Promise<{ data: StudentGroupLive }> {
    return { data: await this.classes.page(slug, groupId) };
  }

  @Post(':id/join')
  @HttpCode(HttpStatus.OK)
  async join(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('groupId', { schema: idSchema }) groupId: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: LiveTicket }> {
    return { data: await this.classes.studentTicket(slug, groupId, id) };
  }

  @Put(':id/hand')
  @HttpCode(HttpStatus.NO_CONTENT)
  async hand(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('groupId', { schema: idSchema }) groupId: string,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: liveHandSchema }) body: z.output<typeof liveHandSchema>,
  ): Promise<void> {
    await this.classes.setHand(slug, groupId, id, body.up);
  }
}
