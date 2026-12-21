import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import {
  type AccessGrant,
  type AccessTargetOption,
  grantAccessSchema,
  revokeAccessSchema,
  type StudentAccess,
  updateAccessSchema,
  type UsageItem,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { AccessService } from '../application/access.service.js';

const idSchema = z.uuid('INVALID');

/**
 * Students' access (M2.1b). Seeing it needs `students.view`; giving, changing and revoking need
 * `students.access.manage`. Giving or lengthening access is selling, so it needs an active plan
 * (D26); revoking does not.
 */
@Controller('workspace/access')
@WorkspaceRoute()
export class AccessController {
  constructor(private readonly access: AccessService) {}

  @Get()
  @RequirePermission('students.view')
  async list(): Promise<{ data: StudentAccess[] }> {
    return { data: await this.access.list() };
  }

  /** Active students against the plan's limit. */
  @Get('usage')
  @RequirePermission('students.view')
  async usage(): Promise<{ data: UsageItem }> {
    return { data: await this.access.studentUsage() };
  }

  /** The courses and books the form offers; needs no content permission of its own. */
  @Get('targets')
  @RequirePermission('students.access.manage')
  async targets(): Promise<{ data: AccessTargetOption[] }> {
    return { data: await this.access.targets() };
  }

  @Post()
  @RequirePermission('students.access.manage')
  @RequireActivePlan()
  async grant(
    @Body({ schema: grantAccessSchema }) body: z.output<typeof grantAccessSchema>,
  ): Promise<{ data: AccessGrant }> {
    return { data: await this.access.grant(body) };
  }

  @Put(':id')
  @RequirePermission('students.access.manage')
  @RequireActivePlan()
  async update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: updateAccessSchema }) body: z.output<typeof updateAccessSchema>,
  ): Promise<{ data: AccessGrant }> {
    return { data: await this.access.update(id, body) };
  }

  @Post(':id/revoke')
  @RequirePermission('students.access.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: revokeAccessSchema }) body: z.output<typeof revokeAccessSchema>,
  ): Promise<void> {
    await this.access.revoke(id, body);
  }
}
