import { Body, Controller, Get, Param, Patch, Post, Put } from '@nestjs/common';
import {
  createPlanSchema,
  planVersionSchema,
  updatePlanSchema,
  type PlanSummary,
} from '@edu/shared';
import { z } from 'zod';
import { AdminRoute } from '../../identity/interface/admin.guard.js';
import { PlansService } from '../application/plans.service.js';

const idSchema = z.uuid('INVALID');

/** Super Admin: teacher plans (D25, D27). */
@Controller('admin/plans')
@AdminRoute()
export class AdminPlansController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  async list(): Promise<{ data: PlanSummary[] }> {
    return { data: await this.plans.list() };
  }

  @Post()
  async create(
    @Body({ schema: createPlanSchema }) body: z.output<typeof createPlanSchema>,
  ): Promise<{ data: PlanSummary }> {
    return { data: await this.plans.create(body) };
  }

  /** Names, order, and whether it is offered; limits and prices change through a new version. */
  @Patch(':id')
  async update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: updatePlanSchema }) body: z.output<typeof updatePlanSchema>,
  ): Promise<{ data: PlanSummary }> {
    return { data: await this.plans.update(id, body) };
  }

  @Put(':id/version')
  async newVersion(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: planVersionSchema }) body: z.output<typeof planVersionSchema>,
  ): Promise<{ data: PlanSummary }> {
    return { data: await this.plans.newVersion(id, body) };
  }
}
