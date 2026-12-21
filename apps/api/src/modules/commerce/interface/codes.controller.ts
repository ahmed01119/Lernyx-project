import { Body, Controller, Get, Header, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  type AccessTargetOption,
  type CodeBatch,
  type CodeBatchDetail,
  type CodeExport,
  createCodeBatchSchema,
  redeemCodeSchema,
  type RedeemResult,
  type UsageItem,
  versionOnlySchema,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { AccessService } from '../application/access.service.js';
import { CodesService } from '../application/codes.service.js';
import { RedeemService } from '../application/redeem.service.js';

const idSchema = z.uuid('INVALID');

/**
 * Prepaid code batches (M2.2a). Seeing them needs `commerce.code.view`; making and disabling,
 * `commerce.code.generate` (making is selling, so it also needs an active plan, D26); the codes
 * in full, `commerce.code.export`.
 */
@Controller('workspace/code-batches')
@WorkspaceRoute()
export class CodeBatchesController {
  constructor(
    private readonly codes: CodesService,
    private readonly access: AccessService,
  ) {}

  @Get()
  @RequirePermission('commerce.code.view')
  async list(): Promise<{ data: CodeBatch[] }> {
    return { data: await this.codes.list() };
  }

  /** Active students against the plan's limit: past it, new students' codes are refused. */
  @Get('usage')
  @RequirePermission('commerce.code.view')
  async usage(): Promise<{ data: UsageItem }> {
    return { data: await this.access.studentUsage() };
  }

  /** The courses and books a batch can be for, with the access terms of their price. */
  @Get('targets')
  @RequirePermission('commerce.code.generate')
  async targets(): Promise<{ data: AccessTargetOption[] }> {
    return { data: await this.access.targets() };
  }

  @Post()
  @RequirePermission('commerce.code.generate')
  @RequireActivePlan()
  async create(
    @Body({ schema: createCodeBatchSchema }) body: z.output<typeof createCodeBatchSchema>,
  ): Promise<{ data: CodeBatch }> {
    return { data: await this.codes.create(body) };
  }

  @Get(':id')
  @RequirePermission('commerce.code.view')
  async detail(@Param('id', { schema: idSchema }) id: string): Promise<{ data: CodeBatchDetail }> {
    return { data: await this.codes.detail(id) };
  }

  @Get(':id/export')
  @RequirePermission('commerce.code.export')
  @Header('Cache-Control', 'no-store')
  async export(@Param('id', { schema: idSchema }) id: string): Promise<{ data: CodeExport }> {
    return { data: await this.codes.export(id) };
  }

  @Post(':id/disable')
  @RequirePermission('commerce.code.generate')
  @HttpCode(HttpStatus.OK)
  async disable(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: versionOnlySchema }) body: z.output<typeof versionOnlySchema>,
  ): Promise<{ data: CodeBatch }> {
    return { data: await this.codes.disableBatch(id, body.version) };
  }
}

/** One code (M2.2a): disabling a lost card. */
@Controller('workspace/access-codes')
@WorkspaceRoute()
export class AccessCodesController {
  constructor(private readonly codes: CodesService) {}

  @Post(':id/disable')
  @RequirePermission('commerce.code.generate')
  @HttpCode(HttpStatus.NO_CONTENT)
  async disable(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: versionOnlySchema }) body: z.output<typeof versionOnlySchema>,
  ): Promise<void> {
    await this.codes.disableCode(id, body.version);
  }
}

/** A student uses a code they bought (M2.2b). No workspace header: the code names the teacher. */
@Controller('access-codes')
export class RedeemController {
  constructor(private readonly codes: RedeemService) {}

  @Post('redeem')
  @HttpCode(HttpStatus.OK)
  async redeem(
    @Body({ schema: redeemCodeSchema }) body: z.output<typeof redeemCodeSchema>,
  ): Promise<{ data: RedeemResult }> {
    return { data: await this.codes.redeem(body.code) };
  }
}
