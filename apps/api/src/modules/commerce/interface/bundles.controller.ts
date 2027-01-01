import { Body, Controller, Get, Param, Post, Put, UseInterceptors } from '@nestjs/common';
import {
  type AccessTargetOption,
  type Bundle,
  createBundleSchema,
  updateBundleSchema,
} from '@edu/shared';
import { z } from 'zod';
import { ForgetPublicPage } from '../../public-page/application/public-page.cache.js';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { AccessService } from '../application/access.service.js';
import { BundlesService } from '../application/bundles.service.js';

/** Bundles (M8.2). Every change answers with the whole list, as the page shows it. */
@Controller('workspace/bundles')
@WorkspaceRoute()
@RequirePermission('commerce.product.manage')
@UseInterceptors(ForgetPublicPage)
export class BundlesController {
  constructor(
    private readonly bundles: BundlesService,
    private readonly access: AccessService,
  ) {}

  @Get()
  async list(): Promise<{ data: Bundle[] }> {
    return { data: await this.bundles.list() };
  }

  /** The courses and books that can go in a bundle. */
  @Get('targets')
  async targets(): Promise<{ data: AccessTargetOption[] }> {
    return { data: await this.access.targets() };
  }

  /** Selling needs an active plan (D26); stopping a bundle does not. */
  @Post()
  @RequireActivePlan()
  async create(
    @Body({ schema: createBundleSchema }) body: z.output<typeof createBundleSchema>,
  ): Promise<{ data: Bundle[] }> {
    return { data: await this.bundles.create(body) };
  }

  @Put(':id')
  async update(
    @Param('id', { schema: z.uuid('INVALID') }) id: string,
    @Body({ schema: updateBundleSchema }) body: z.output<typeof updateBundleSchema>,
  ): Promise<{ data: Bundle[] }> {
    return { data: await this.bundles.update(id, body) };
  }
}
