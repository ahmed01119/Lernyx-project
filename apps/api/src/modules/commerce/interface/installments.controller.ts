import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  postponeInstallmentSchema,
  type StudentInstallmentPlan,
  type TeamInstallmentPlan,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { InstallmentsService } from '../application/installments.service.js';

const idSchema = z.uuid('INVALID');
const listSchema = z.object({ state: z.enum(['active', 'closed']).default('active') });

/** Prices students are paying in parts (M8.3), seen and handled by those who handle receipts. */
@Controller('workspace/installments')
@WorkspaceRoute()
export class InstallmentsController {
  constructor(private readonly installments: InstallmentsService) {}

  @Get()
  @RequirePermission('commerce.receipt.view')
  async list(
    @Query({ schema: listSchema }) query: z.output<typeof listSchema>,
  ): Promise<{ data: TeamInstallmentPlan[] }> {
    return { data: await this.installments.list(query.state === 'active') };
  }

  @Post(':id/postpone')
  @RequirePermission('commerce.receipt.approve')
  @HttpCode(HttpStatus.OK)
  async postpone(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: postponeInstallmentSchema }) body: z.output<typeof postponeInstallmentSchema>,
  ): Promise<{ data: TeamInstallmentPlan }> {
    return { data: await this.installments.postpone(id, body) };
  }

  @Post(':id/cancel')
  @RequirePermission('commerce.receipt.approve')
  @HttpCode(HttpStatus.OK)
  async cancel(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: postponeInstallmentSchema.pick({ version: true }) }) body: { version: number },
  ): Promise<{ data: TeamInstallmentPlan }> {
    return { data: await this.installments.cancel(id, body.version) };
  }
}

/** A student's own plans with every teacher (M8.3). */
@Controller('learn/installments')
export class MyInstallmentsController {
  constructor(private readonly installments: InstallmentsService) {}

  @Get()
  async list(): Promise<{ data: StudentInstallmentPlan[] }> {
    return { data: await this.installments.mine() };
  }
}
