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
  Query,
  UseInterceptors,
} from '@nestjs/common';
import {
  type GroupDetail,
  type GroupList,
  type GroupOptions,
  groupListQuerySchema,
  groupSchema,
  groupSlotsSchema,
  type Timetable,
  timetableQuerySchema,
} from '@edu/shared';
import { z } from 'zod';
import { ForgetPublicPage } from '../../public-page/application/public-page.cache.js';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { GroupsService } from '../application/groups.service.js';

const idSchema = z.uuid('INVALID');

/**
 * A center's groups and timetable (M5.3, D98). Every member reads them, scoped by the service:
 * without `centers.group.view_all` a member sees the groups they teach.
 */
@Controller('workspace')
@WorkspaceRoute()
// Branches, groups and their times show on the center's public page (M5.4a).
@UseInterceptors(ForgetPublicPage)
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  @Get('groups')
  async list(
    @Query({ schema: groupListQuerySchema }) query: z.output<typeof groupListQuerySchema>,
  ): Promise<{ data: GroupList }> {
    return { data: await this.groups.list(query) };
  }

  @Post('groups')
  @RequirePermission('centers.group.manage')
  @RequireActivePlan()
  async create(
    @Body({ schema: groupSchema }) body: z.output<typeof groupSchema>,
  ): Promise<{ data: GroupDetail }> {
    return { data: await this.groups.create(body) };
  }

  @Get('groups/options')
  async options(): Promise<{ data: GroupOptions }> {
    return { data: await this.groups.options() };
  }

  @Get('groups/:id')
  async detail(@Param('id', { schema: idSchema }) id: string): Promise<{ data: GroupDetail }> {
    return { data: await this.groups.detail(id) };
  }

  @Patch('groups/:id')
  @RequirePermission('centers.group.manage')
  @RequireActivePlan()
  async update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: groupSchema }) body: z.output<typeof groupSchema>,
  ): Promise<{ data: GroupDetail }> {
    return { data: await this.groups.update(id, body) };
  }

  @Put('groups/:id/slots')
  @RequirePermission('centers.schedule.manage')
  @RequireActivePlan()
  async setSlots(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: groupSlotsSchema }) body: z.output<typeof groupSlotsSchema>,
  ): Promise<{ data: GroupDetail }> {
    return { data: await this.groups.setSlots(id, body) };
  }

  @Post('groups/:id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('centers.group.manage')
  async archive(@Param('id', { schema: idSchema }) id: string): Promise<{ data: GroupDetail }> {
    return { data: await this.groups.setArchived(id, true) };
  }

  @Post('groups/:id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('centers.group.manage')
  @RequireActivePlan()
  async restore(@Param('id', { schema: idSchema }) id: string): Promise<{ data: GroupDetail }> {
    return { data: await this.groups.setArchived(id, false) };
  }

  @Get('timetable')
  async timetable(
    @Query({ schema: timetableQuerySchema }) query: z.output<typeof timetableQuerySchema>,
  ): Promise<{ data: Timetable }> {
    return { data: await this.groups.timetable(query) };
  }
}
