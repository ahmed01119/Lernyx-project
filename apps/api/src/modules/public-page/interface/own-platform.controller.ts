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
  Req,
} from '@nestjs/common';
import {
  type AddressCheck,
  addressQuerySchema,
  type AdminPlatform,
  adminPlatformsQuerySchema,
  decidePlatformSchema,
  LOGO_MAX_BYTES,
  type OwnPlatform,
  ownPlatformSchema,
  suspendPlatformSchema,
} from '@edu/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { AdminRoute } from '../../identity/interface/admin.guard.js';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { AdminPlatformsService } from '../application/admin-platforms.service.js';
import { OwnPlatformService } from '../application/own-platform.service.js';
import { readLimited } from './public-page.controller.js';

const idSchema = z.uuid('INVALID');

/** The owner's own platform (M2.5a): the form, the logo, the request. */
@Controller('workspace/own-platform')
@WorkspaceRoute()
@RequirePermission('workspace.own_platform.manage')
export class OwnPlatformController {
  constructor(private readonly platform: OwnPlatformService) {}

  @Get()
  async get(): Promise<{ data: OwnPlatform }> {
    return { data: await this.platform.get() };
  }

  @Get('address')
  async check(
    @Query({ schema: addressQuerySchema }) query: z.output<typeof addressQuerySchema>,
  ): Promise<{ data: AddressCheck }> {
    return { data: await this.platform.check(query.address) };
  }

  @Put()
  async save(
    @Body({ schema: ownPlatformSchema }) body: z.output<typeof ownPlatformSchema>,
  ): Promise<{ data: OwnPlatform }> {
    return { data: await this.platform.save(body) };
  }

  /** The cropped square as the request body (`image/png`, `image/webp` or `image/jpeg`). */
  @Put('logo')
  async logo(@Req() req: Request): Promise<{ data: OwnPlatform }> {
    return { data: await this.platform.setLogo(await readLimited(req, LOGO_MAX_BYTES)) };
  }
}

/** Own platforms for the Super Admin: requests to decide on, and live ones to stop. */
@Controller('admin/platforms')
@AdminRoute()
export class AdminPlatformsController {
  constructor(private readonly platforms: AdminPlatformsService) {}

  @Get()
  async list(
    @Query({ schema: adminPlatformsQuerySchema }) query: z.output<typeof adminPlatformsQuerySchema>,
  ): Promise<{ data: AdminPlatform[] }> {
    return { data: await this.platforms.list(query.state) };
  }

  /** Requests waiting, for the menu. */
  @Get('summary')
  async summary(): Promise<{ data: { waiting: number } }> {
    return { data: { waiting: await this.platforms.waiting() } };
  }

  @Post(':workspaceId/decide')
  @HttpCode(HttpStatus.OK)
  async decide(
    @Param('workspaceId', { schema: idSchema }) workspaceId: string,
    @Body({ schema: decidePlatformSchema }) body: z.output<typeof decidePlatformSchema>,
  ): Promise<{ data: AdminPlatform }> {
    return { data: await this.platforms.decide(workspaceId, body) };
  }

  @Post(':workspaceId/suspend')
  @HttpCode(HttpStatus.OK)
  async suspend(
    @Param('workspaceId', { schema: idSchema }) workspaceId: string,
    @Body({ schema: suspendPlatformSchema }) body: z.output<typeof suspendPlatformSchema>,
  ): Promise<{ data: AdminPlatform }> {
    return { data: await this.platforms.suspend(workspaceId, body) };
  }
}
