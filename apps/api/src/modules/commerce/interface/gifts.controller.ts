import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import { type TeamGift, versionOnlySchema } from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { GiftsService } from '../application/gifts.service.js';

const listSchema = z.object({ state: z.enum(['open', 'closed']).default('open') });

/** Gifts paid by transfer (M8.4), seen and handled by those who handle receipts. */
@Controller('workspace/gifts')
@WorkspaceRoute()
export class GiftsController {
  constructor(private readonly gifts: GiftsService) {}

  @Get()
  @RequirePermission('commerce.receipt.view')
  async list(
    @Query({ schema: listSchema }) query: z.output<typeof listSchema>,
  ): Promise<{ data: TeamGift[] }> {
    return { data: await this.gifts.list(query.state === 'open') };
  }

  @Post(':id/stop')
  @RequirePermission('commerce.receipt.approve')
  @HttpCode(HttpStatus.OK)
  async stop(
    @Param('id', { schema: z.uuid('INVALID') }) id: string,
    @Body({ schema: versionOnlySchema }) body: z.output<typeof versionOnlySchema>,
  ): Promise<{ data: TeamGift }> {
    return { data: await this.gifts.stop(id, body.version) };
  }
}
