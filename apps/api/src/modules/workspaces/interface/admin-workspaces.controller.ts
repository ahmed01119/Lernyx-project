import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  adminWorkspaceQuerySchema,
  recordSubscriptionSchema,
  reviewReasonSchema,
  type AdminWorkspaceBilling,
  type AdminWorkspaceDetail,
  type AdminWorkspaceSummary,
} from '@edu/shared';
import { z } from 'zod';
import { AdminRoute } from '../../identity/interface/admin.guard.js';
import { AdminWorkspacesService } from '../application/admin-workspaces.service.js';
import { BillingViewService } from '../application/billing-view.service.js';

const idSchema = z.uuid('INVALID');
const optionalNoteSchema = z.object({ reason: z.string().trim().max(500, 'TOO_LONG').optional() });

/** Super Admin: teacher applications and workspace status (D23, D65). */
@Controller('admin/workspaces')
@AdminRoute()
export class AdminWorkspacesController {
  constructor(
    private readonly workspaces: AdminWorkspacesService,
    private readonly billing: BillingViewService,
  ) {}

  @Get(':id/billing')
  async billingView(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: AdminWorkspaceBilling }> {
    return { data: await this.billing.forAdmin(id) };
  }

  /** Records a manual transfer and the subscription it pays for (D28). */
  @Post(':id/subscriptions')
  async recordSubscription(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: recordSubscriptionSchema }) body: z.output<typeof recordSubscriptionSchema>,
  ): Promise<{ data: AdminWorkspaceBilling }> {
    return { data: await this.billing.record(id, body) };
  }

  /** `?status=PENDING_APPROVAL` is the review queue. */
  @Get()
  async list(
    @Query({ schema: adminWorkspaceQuerySchema }) query: z.output<typeof adminWorkspaceQuerySchema>,
  ): Promise<{ data: AdminWorkspaceSummary[]; nextCursor: string | null }> {
    return this.workspaces.list(query);
  }

  @Get(':id')
  async detail(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: AdminWorkspaceDetail }> {
    return { data: await this.workspaces.detail(id) };
  }

  /** Activates the workspace and starts the free trial. */
  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  async approve(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: optionalNoteSchema }) body: z.output<typeof optionalNoteSchema>,
  ): Promise<{ data: AdminWorkspaceDetail }> {
    return { data: await this.workspaces.decide(id, 'approve', body.reason) };
  }

  /** The reason is shown to the teacher, who can fix and resubmit. */
  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  async reject(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: reviewReasonSchema }) body: z.output<typeof reviewReasonSchema>,
  ): Promise<{ data: AdminWorkspaceDetail }> {
    return { data: await this.workspaces.decide(id, 'reject', body.reason) };
  }

  @Post(':id/suspend')
  @HttpCode(HttpStatus.OK)
  async suspend(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: reviewReasonSchema }) body: z.output<typeof reviewReasonSchema>,
  ): Promise<{ data: AdminWorkspaceDetail }> {
    return { data: await this.workspaces.decide(id, 'suspend', body.reason) };
  }

  @Post(':id/reactivate')
  @HttpCode(HttpStatus.OK)
  async reactivate(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: AdminWorkspaceDetail }> {
    return { data: await this.workspaces.decide(id, 'reactivate') };
  }
}
