import { Controller, Get, Header, Query, StreamableFile } from '@nestjs/common';
import {
  type PlatformActivity,
  type PlatformGrowth,
  type PlatformTeachers,
  periodQuerySchema,
  periodSheetQuerySchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AdminRoute } from '../../identity/interface/admin.guard.js';
import { PlatformReportsService } from '../application/platform-reports.service.js';
import { download } from './reports.controller.js';

type PeriodQuery = z.output<typeof periodQuerySchema>;

/** The Super Admin's platform reports (M4.5c-1, D95). */
@Controller('admin/reports')
@AdminRoute()
export class PlatformReportsController {
  constructor(private readonly reports: PlatformReportsService) {}

  @Get('growth')
  async growth(
    @Query({ schema: periodQuerySchema }) q: PeriodQuery,
  ): Promise<{ data: PlatformGrowth }> {
    return { data: await this.reports.growth(q) };
  }

  @Get('activity')
  async activity(
    @Query({ schema: periodQuerySchema }) q: PeriodQuery,
  ): Promise<{ data: PlatformActivity }> {
    return { data: await this.reports.activity(q) };
  }

  @Get('teachers')
  async teachers(
    @Query({ schema: periodQuerySchema }) q: PeriodQuery,
  ): Promise<{ data: PlatformTeachers }> {
    return { data: await this.reports.teachers(q) };
  }

  @Get('sheets/teachers')
  @Header('Cache-Control', 'no-store')
  async teachersSheet(
    @Query({ schema: periodSheetQuerySchema }) q: z.output<typeof periodSheetQuerySchema>,
  ): Promise<StreamableFile> {
    return download(await this.reports.teachersSheet(q.lang, q));
  }
}
