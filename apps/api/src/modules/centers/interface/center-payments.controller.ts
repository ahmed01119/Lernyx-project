import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  collectSchema,
  discountSchema,
  voidReceiptSchema,
  type CollectResult,
  type PrintedReceipt,
  type StudentAccount,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequireActivePlan,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { CenterPaymentsService } from '../application/center-payments.service.js';

const idSchema = z.uuid('INVALID');

/**
 * Cash at a center's desk (M5.8, D129): a student's statement, receipts, voids and discounts.
 * The service checks who may do what; each change answers with the statement as it is now.
 */
@Controller('workspace')
@WorkspaceRoute()
export class CenterPaymentsController {
  constructor(private readonly payments: CenterPaymentsService) {}

  @Get('center-students/:id/account')
  async account(@Param('id', { schema: idSchema }) id: string): Promise<{ data: StudentAccount }> {
    return { data: await this.payments.account(id) };
  }

  @Post('center-students/:id/receipts')
  @RequireActivePlan()
  async collect(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: collectSchema }) body: z.output<typeof collectSchema>,
  ): Promise<{ data: CollectResult }> {
    return { data: await this.payments.collect(id, body) };
  }

  @Get('center-receipts/:id')
  async receipt(@Param('id', { schema: idSchema }) id: string): Promise<{ data: PrintedReceipt }> {
    return { data: await this.payments.printed(id) };
  }

  @Post('center-receipts/:id/void')
  @HttpCode(HttpStatus.OK)
  @RequireActivePlan()
  async voidReceipt(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: voidReceiptSchema }) body: z.output<typeof voidReceiptSchema>,
  ): Promise<{ data: StudentAccount }> {
    return { data: await this.payments.voidReceipt(id, body.reason) };
  }

  @Post('center-dues/:id/discount')
  @HttpCode(HttpStatus.OK)
  @RequireActivePlan()
  async discount(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: discountSchema }) body: z.output<typeof discountSchema>,
  ): Promise<{ data: StudentAccount }> {
    return { data: await this.payments.discount(id, body) };
  }
}
