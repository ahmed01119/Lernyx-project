import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Put } from '@nestjs/common';
import {
  type ReferralBoard,
  type ReferralProgram,
  saveReferralProgramSchema,
  type StudentInvite,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { ReferralsService } from '../application/referrals.service.js';

/** Referrals (M8.5), by whoever manages coupons. Every change answers with the whole page. */
@Controller('workspace/referrals')
@WorkspaceRoute()
@RequirePermission('commerce.coupon.manage')
export class ReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  @Get()
  async board(): Promise<{ data: ReferralBoard }> {
    return { data: await this.referrals.board() };
  }

  @Put('program')
  async save(
    @Body({ schema: saveReferralProgramSchema }) body: ReferralProgram,
  ): Promise<{ data: ReferralBoard }> {
    return { data: await this.referrals.save(body) };
  }

  @Post(':id/stop')
  @HttpCode(HttpStatus.OK)
  async stop(
    @Param('id', { schema: z.uuid('INVALID') }) id: string,
  ): Promise<{ data: ReferralBoard }> {
    return { data: await this.referrals.stop(id) };
  }
}

/** A student's links and earned coupons, with every teacher. */
@Controller('learn/invites')
export class InvitesController {
  constructor(private readonly referrals: ReferralsService) {}

  @Get()
  async mine(): Promise<{ data: StudentInvite[] }> {
    return { data: await this.referrals.mine() };
  }
}
