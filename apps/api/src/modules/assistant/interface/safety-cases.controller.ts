import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  handleSafetySchema,
  type SafetyCase,
  type SafetyCasePage,
  safetyQueueSchema,
} from '@edu/shared';
import { z } from 'zod';
import { AdminRoute } from '../../identity/interface/admin.guard.js';
import { SafetyCases } from '../application/safety-cases.js';

const idSchema = z.uuid('INVALID');

/** Conversations closed for a student's safety (D123), for the Super Admin. */
@Controller('admin/safety-cases')
@AdminRoute()
export class SafetyCasesController {
  constructor(private readonly cases: SafetyCases) {}

  @Get()
  async list(
    @Query({ schema: safetyQueueSchema }) query: z.output<typeof safetyQueueSchema>,
  ): Promise<SafetyCasePage> {
    return this.cases.list(query);
  }

  /** How many are new, for the menu. */
  @Get('summary')
  async summary(): Promise<{ data: { waiting: number } }> {
    return { data: { waiting: await this.cases.waiting() } };
  }

  /** Each opening is logged. */
  @Get(':id')
  async open(@Param('id', { schema: idSchema }) id: string): Promise<{ data: SafetyCase }> {
    return { data: await this.cases.open(id) };
  }

  @Post(':id/show')
  @HttpCode(HttpStatus.OK)
  async show(@Param('id', { schema: idSchema }) id: string): Promise<{ data: SafetyCase }> {
    return { data: await this.cases.show(id) };
  }

  @Post(':id/handle')
  @HttpCode(HttpStatus.OK)
  async handle(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: handleSafetySchema }) body: z.output<typeof handleSafetySchema>,
  ): Promise<{ data: SafetyCase }> {
    return { data: await this.cases.handle(id, body.note) };
  }
}
