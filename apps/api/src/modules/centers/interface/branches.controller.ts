import { Body, Controller, Get, Param, Patch, Post, Query, UseInterceptors } from '@nestjs/common';
import {
  type BranchDetail,
  type BranchList,
  branchListQuerySchema,
  branchSchema,
  roomSchema,
} from '@edu/shared';
import { z } from 'zod';
import { ForgetPublicPage } from '../../public-page/application/public-page.cache.js';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { BranchesService } from '../application/branches.service.js';

const idSchema = z.uuid('INVALID');

/**
 * A center's branches and rooms (M5.1, D96). Every member of the center reads them, since
 * groups and attendance will point at them; holders of `centers.branch.manage` change them.
 */
@Controller('workspace')
@WorkspaceRoute()
// Branches, groups and their times show on the center's public page (M5.4a).
@UseInterceptors(ForgetPublicPage)
export class BranchesController {
  constructor(private readonly branches: BranchesService) {}

  @Get('branches')
  async list(
    @Query({ schema: branchListQuerySchema }) query: z.output<typeof branchListQuerySchema>,
  ): Promise<{ data: BranchList }> {
    return { data: await this.branches.list(query.archived) };
  }

  @Post('branches')
  @RequirePermission('centers.branch.manage')
  @RequireActivePlan()
  async create(
    @Body({ schema: branchSchema }) body: z.output<typeof branchSchema>,
  ): Promise<{ data: BranchDetail }> {
    return { data: await this.branches.create(body) };
  }

  @Get('branches/:id')
  async detail(@Param('id', { schema: idSchema }) id: string): Promise<{ data: BranchDetail }> {
    return { data: await this.branches.detail(id) };
  }

  @Patch('branches/:id')
  @RequirePermission('centers.branch.manage')
  async update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: branchSchema }) body: z.output<typeof branchSchema>,
  ): Promise<{ data: BranchDetail }> {
    return { data: await this.branches.update(id, body) };
  }

  @Post('branches/:id/archive')
  @RequirePermission('centers.branch.manage')
  async archive(@Param('id', { schema: idSchema }) id: string): Promise<{ data: BranchDetail }> {
    return { data: await this.branches.setArchived(id, true) };
  }

  @Post('branches/:id/restore')
  @RequirePermission('centers.branch.manage')
  @RequireActivePlan()
  async restore(@Param('id', { schema: idSchema }) id: string): Promise<{ data: BranchDetail }> {
    return { data: await this.branches.setArchived(id, false) };
  }

  @Post('branches/:id/rooms')
  @RequirePermission('centers.branch.manage')
  @RequireActivePlan()
  async addRoom(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: roomSchema }) body: z.output<typeof roomSchema>,
  ): Promise<{ data: BranchDetail }> {
    return { data: await this.branches.addRoom(id, body) };
  }

  @Patch('rooms/:id')
  @RequirePermission('centers.branch.manage')
  async updateRoom(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: roomSchema }) body: z.output<typeof roomSchema>,
  ): Promise<{ data: BranchDetail }> {
    return { data: await this.branches.updateRoom(id, body) };
  }

  @Post('rooms/:id/archive')
  @RequirePermission('centers.branch.manage')
  async archiveRoom(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: BranchDetail }> {
    return { data: await this.branches.setRoomArchived(id, true) };
  }

  @Post('rooms/:id/restore')
  @RequirePermission('centers.branch.manage')
  async restoreRoom(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: BranchDetail }> {
    return { data: await this.branches.setRoomArchived(id, false) };
  }
}
