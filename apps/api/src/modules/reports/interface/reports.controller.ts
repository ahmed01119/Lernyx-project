import { Controller, Get, Header, Query, StreamableFile } from '@nestjs/common';
import {
  type MarksReport,
  marksSheetQuerySchema,
  reportQuerySchema,
  type SalesReport,
  salesSheetQuerySchema,
  type StudentsReport,
  studentsSheetQuerySchema,
} from '@edu/shared';
import type { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { ReportsService, type SheetDownload } from '../application/reports.service.js';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * The teacher's reports (M4.5a, D95). Students and marks need `reports.view`, sales
 * `reports.financial.view`; the sheets `students.export`, or `reports.export` (and the financial
 * right for sales).
 */
@Controller('workspace/reports')
@WorkspaceRoute()
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('courses')
  @RequirePermission('reports.view')
  async courses(): Promise<{ data: { id: string; title: string }[] }> {
    return { data: await this.reports.courses() };
  }

  @Get('students')
  @RequirePermission('reports.view')
  async students(
    @Query({ schema: reportQuerySchema }) q: z.output<typeof reportQuerySchema>,
  ): Promise<{ data: StudentsReport }> {
    return { data: await this.reports.students(q) };
  }

  @Get('marks')
  @RequirePermission('reports.view')
  async marks(
    @Query({ schema: reportQuerySchema }) q: z.output<typeof reportQuerySchema>,
  ): Promise<{ data: MarksReport }> {
    return { data: await this.reports.marksReport(q) };
  }

  @Get('sales')
  @RequirePermission('reports.financial.view')
  async sales(
    @Query({ schema: reportQuerySchema }) q: z.output<typeof reportQuerySchema>,
  ): Promise<{ data: SalesReport }> {
    return { data: await this.reports.sales(q) };
  }

  @Get('sheets/students')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('students.export')
  async studentsSheet(
    @Query({ schema: studentsSheetQuerySchema }) q: z.output<typeof studentsSheetQuerySchema>,
  ): Promise<StreamableFile> {
    return download(await this.reports.studentsSheet(q.lang, q.courseId));
  }

  @Get('sheets/marks')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('reports.export')
  async marksSheet(
    @Query({ schema: marksSheetQuerySchema }) q: z.output<typeof marksSheetQuerySchema>,
  ): Promise<StreamableFile> {
    return download(await this.reports.marksSheet(q.lang, q.courseId));
  }

  @Get('sheets/sales')
  @Header('Cache-Control', 'no-store')
  @RequirePermission('reports.export', 'reports.financial.view')
  async salesSheet(
    @Query({ schema: salesSheetQuerySchema }) q: z.output<typeof salesSheetQuerySchema>,
  ): Promise<StreamableFile> {
    return download(await this.reports.salesSheet(q.lang, q));
  }
}

export function download(sheet: SheetDownload): StreamableFile {
  return new StreamableFile(sheet.file, {
    type: XLSX,
    length: sheet.file.length,
    disposition: `attachment; filename="${sheet.name}"`,
  });
}
