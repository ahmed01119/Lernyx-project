import { Body, Controller, Delete, Get, Param, Put, Query, UseInterceptors } from '@nestjs/common';
import { type Pricing, setPriceSchema } from '@edu/shared';
import { z } from 'zod';
import { ForgetPublicPage } from '../../public-page/application/public-page.cache.js';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { PricingService } from '../application/pricing.service.js';

const idSchema = z.uuid('INVALID');
/** Removing names the version read, in the address (DELETE carries no body). */
const versionSchema = z.object({ version: z.coerce.number().int().min(1) });

/**
 * Prices of courses and books (M2.1). Anyone who sees the course or book sees its price; setting
 * or removing one needs `commerce.price.edit`, and setting one an active plan (D26: no selling
 * after the grace period). Prices show on the public pages, so changes drop their cache.
 */
@Controller('workspace')
@WorkspaceRoute()
@UseInterceptors(ForgetPublicPage)
export class PricingController {
  constructor(private readonly pricing: PricingService) {}

  @Get('courses/:id/price')
  @RequirePermission('content.course.view')
  async coursePrice(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: Pricing | null }> {
    return { data: await this.pricing.get({ kind: 'COURSE', id }) };
  }

  @Put('courses/:id/price')
  @RequirePermission('commerce.price.edit')
  @RequireActivePlan()
  async setCoursePrice(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: setPriceSchema }) body: z.output<typeof setPriceSchema>,
  ): Promise<{ data: Pricing }> {
    return { data: await this.pricing.set({ kind: 'COURSE', id }, body) };
  }

  @Delete('courses/:id/price')
  @RequirePermission('commerce.price.edit')
  async removeCoursePrice(
    @Param('id', { schema: idSchema }) id: string,
    @Query({ schema: versionSchema }) query: z.output<typeof versionSchema>,
  ): Promise<{ data: Pricing }> {
    return { data: await this.pricing.remove({ kind: 'COURSE', id }, query.version) };
  }

  @Get('books/:id/price')
  @RequirePermission('content.book.view')
  async bookPrice(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: Pricing | null }> {
    return { data: await this.pricing.get({ kind: 'BOOK', id }) };
  }

  @Put('books/:id/price')
  @RequirePermission('commerce.price.edit')
  @RequireActivePlan()
  async setBookPrice(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: setPriceSchema }) body: z.output<typeof setPriceSchema>,
  ): Promise<{ data: Pricing }> {
    return { data: await this.pricing.set({ kind: 'BOOK', id }, body) };
  }

  @Delete('books/:id/price')
  @RequirePermission('commerce.price.edit')
  async removeBookPrice(
    @Param('id', { schema: idSchema }) id: string,
    @Query({ schema: versionSchema }) query: z.output<typeof versionSchema>,
  ): Promise<{ data: Pricing }> {
    return { data: await this.pricing.remove({ kind: 'BOOK', id }, query.version) };
  }
}
