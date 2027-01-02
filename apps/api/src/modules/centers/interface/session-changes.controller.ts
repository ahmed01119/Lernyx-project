import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import {
  addSessionSchema,
  cancelDayQuerySchema,
  cancelDaySchema,
  cancelSessionSchema,
  type DaySessions,
  type GroupDetail,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { ForgetPublicPage } from '../../public-page/application/public-page.cache.js';
import { SessionChangesService } from '../application/session-changes.service.js';

const idSchema = z.uuid('INVALID');

/**
 * Cancelled sessions, make-ups and added ones (M5.7), by members who manage the timetable. Each
 * answers with the group as it is now.
 */
@Controller('workspace')
@WorkspaceRoute()
@RequirePermission('centers.schedule.manage')
// The center's public page shows the next session of each group (M5.4a).
@UseInterceptors(ForgetPublicPage)
export class SessionChangesController {
  constructor(private readonly changes: SessionChangesService) {}

  @Post('group-sessions/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequireActivePlan()
  async cancel(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: cancelSessionSchema }) body: z.output<typeof cancelSessionSchema>,
  ): Promise<{ data: GroupDetail }> {
    return { data: await this.changes.cancel(id, body.reason ?? null) };
  }

  @Post('group-sessions/:id/restore')
  @HttpCode(HttpStatus.OK)
  @RequireActivePlan()
  async restore(@Param('id', { schema: idSchema }) id: string): Promise<{ data: GroupDetail }> {
    return { data: await this.changes.restore(id) };
  }

  @Post('groups/:id/sessions')
  @RequireActivePlan()
  async add(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: addSessionSchema }) body: z.output<typeof addSessionSchema>,
  ): Promise<{ data: GroupDetail }> {
    return { data: await this.changes.add(id, body) };
  }

  @Get('branches/:id/day')
  async day(
    @Param('id', { schema: idSchema }) id: string,
    @Query({ schema: cancelDayQuerySchema }) query: z.output<typeof cancelDayQuerySchema>,
  ): Promise<{ data: DaySessions }> {
    return { data: await this.changes.day(id, query.date) };
  }

  @Post('branches/:id/day/cancel')
  @HttpCode(HttpStatus.OK)
  @RequireActivePlan()
  async cancelDay(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: cancelDaySchema }) body: z.output<typeof cancelDaySchema>,
  ): Promise<{ data: { cancelled: number } }> {
    return { data: await this.changes.cancelDay(id, body) };
  }
}
