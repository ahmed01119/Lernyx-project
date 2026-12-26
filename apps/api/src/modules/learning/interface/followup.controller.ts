import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  alertCloseSchema,
  type AlertRuleSetting,
  alertRulesSchema,
  followupContactSchema,
  type FollowupDetail,
  type FollowupPage,
  followupQuerySchema,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { FollowupService } from '../application/followup.service.js';

const idSchema = z.uuid('INVALID');

/**
 * Students to follow up (M4.4a). Reading needs `learning.alert.view`; taking a student, writing
 * calls and closing alerts need `learning.followup.manage` too.
 */
@Controller('workspace/followup')
@WorkspaceRoute()
export class FollowupController {
  constructor(private readonly followup: FollowupService) {}

  @Get()
  @RequirePermission('learning.alert.view')
  list(
    @Query({ schema: followupQuerySchema }) query: z.output<typeof followupQuerySchema>,
  ): Promise<FollowupPage> {
    return this.followup.list(query);
  }

  @Get('courses')
  @RequirePermission('learning.alert.view')
  async courses(): Promise<{ data: { id: string; title: string }[] }> {
    return { data: await this.followup.courses() };
  }

  @Get(':studentId')
  @RequirePermission('learning.alert.view')
  async detail(
    @Param('studentId', { schema: idSchema }) studentId: string,
  ): Promise<{ data: FollowupDetail }> {
    return { data: await this.followup.detail(studentId) };
  }

  @Post(':studentId/take')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('learning.alert.view', 'learning.followup.manage')
  async take(
    @Param('studentId', { schema: idSchema }) studentId: string,
  ): Promise<{ data: FollowupDetail }> {
    return { data: await this.followup.take(studentId) };
  }

  @Post(':studentId/release')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('learning.alert.view', 'learning.followup.manage')
  async release(
    @Param('studentId', { schema: idSchema }) studentId: string,
  ): Promise<{ data: FollowupDetail }> {
    return { data: await this.followup.release(studentId) };
  }

  @Post(':studentId/contacts')
  @RequirePermission('learning.alert.view', 'learning.followup.manage')
  async contact(
    @Param('studentId', { schema: idSchema }) studentId: string,
    @Body({ schema: followupContactSchema }) body: z.output<typeof followupContactSchema>,
  ): Promise<{ data: FollowupDetail }> {
    return { data: await this.followup.contact(studentId, body) };
  }

  @Post(':studentId/alerts/close')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('learning.alert.view', 'learning.followup.manage')
  async close(
    @Param('studentId', { schema: idSchema }) studentId: string,
    @Body({ schema: alertCloseSchema }) body: z.output<typeof alertCloseSchema>,
  ): Promise<{ data: FollowupDetail }> {
    return { data: await this.followup.close(studentId, body) };
  }
}

/** The teacher's alert rules (M4.4a): read with `learning.alert.view`, set with `.manage`. */
@Controller('workspace/alert-rules')
@WorkspaceRoute()
export class AlertRulesController {
  constructor(private readonly followup: FollowupService) {}

  @Get()
  @RequirePermission('learning.alert.view')
  async get(): Promise<{ data: AlertRuleSetting[] }> {
    return { data: await this.followup.ruleSettings() };
  }

  @Put()
  @RequirePermission('learning.alert.manage')
  async save(
    @Body({ schema: alertRulesSchema }) body: z.output<typeof alertRulesSchema>,
  ): Promise<{ data: AlertRuleSetting[] }> {
    return { data: await this.followup.saveRules(body) };
  }
}
