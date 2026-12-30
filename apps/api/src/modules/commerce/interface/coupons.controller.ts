import { Body, Controller, Get, Param, Post, Put } from '@nestjs/common';
import {
  type AccessTargetOption,
  type Coupon,
  createCouponSchema,
  updateCouponSchema,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { AccessService } from '../application/access.service.js';
import { CouponsService } from '../application/coupons.service.js';

/** Discount coupons (M8.1). Every change answers with the whole list, as the page shows it. */
@Controller('workspace/coupons')
@WorkspaceRoute()
@RequirePermission('commerce.coupon.manage')
export class CouponsController {
  constructor(
    private readonly coupons: CouponsService,
    private readonly access: AccessService,
  ) {}

  @Get()
  async list(): Promise<{ data: Coupon[] }> {
    return { data: await this.coupons.list() };
  }

  /** The courses and books a coupon can be for. */
  @Get('targets')
  async targets(): Promise<{ data: AccessTargetOption[] }> {
    return { data: await this.access.targets() };
  }

  /** Selling needs an active plan (D26); closing or limiting a coupon does not. */
  @Post()
  @RequireActivePlan()
  async create(
    @Body({ schema: createCouponSchema }) body: z.output<typeof createCouponSchema>,
  ): Promise<{ data: Coupon[] }> {
    return { data: await this.coupons.create(body) };
  }

  @Put(':id')
  async update(
    @Param('id', { schema: z.uuid('INVALID') }) id: string,
    @Body({ schema: updateCouponSchema }) body: z.output<typeof updateCouponSchema>,
  ): Promise<{ data: Coupon[] }> {
    return { data: await this.coupons.update(id, body) };
  }
}
