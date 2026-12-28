import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  activityQuerySchema,
  cursorQuerySchema,
  invitationRequestSchema,
  memberAccessSchema,
  roleRequestSchema,
  type ActivityEntry,
  type DeviceSummary,
  type InvitationSummary,
  type MemberSummary,
  type RoleSummary,
  type StaffOverviewEntry,
  type StaffSeats,
  type WorkspaceAccess,
  type WorkspaceBilling,
} from '@edu/shared';
import { z } from 'zod';
import { actingMember } from '../application/acting-member.js';
import { StaffService } from '../application/staff.service.js';
import { StudentDevicesService, SupervisionService } from '../application/supervision.service.js';
import { WorkspaceAccessService } from '../application/workspace-access.service.js';
import { BillingViewService } from '../application/billing-view.service.js';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from './workspace-route.decorator.js';

const idSchema = z.uuid('INVALID');

/** Everything inside the active workspace (`X-Workspace-Id`), gated by permissions (D66). */
@Controller('workspace')
@WorkspaceRoute()
export class WorkspaceController {
  constructor(
    private readonly access: WorkspaceAccessService,
    private readonly staff: StaffService,
    private readonly supervision: SupervisionService,
    private readonly devices: StudentDevicesService,
    private readonly billing: BillingViewService,
  ) {}

  /** The caller's own access: what the web app shows and hides. */
  @Get()
  async current(): Promise<{ data: WorkspaceAccess }> {
    const actor = actingMember();
    const access = (await this.access.resolve(actor.workspaceId, actor.userId))!;
    return {
      data: {
        workspace: { ...access.workspace, isOwner: access.isOwner },
        memberId: access.memberId,
        isTeacher: access.isTeacher,
        permissions: access.permissions,
        subscription: { state: access.plan.state, endsAt: access.plan.endsAt },
      },
    };
  }

  /** The workspace's plan, limits and usage (owner only: billing is an owner permission). */
  @Get('billing')
  @RequirePermission('billing.manage')
  async billingView(): Promise<{ data: WorkspaceBilling }> {
    return { data: await this.billing.forWorkspace(actingMember().workspaceId) };
  }

  // ---- Members ----

  @Get('members')
  @RequirePermission('members.view')
  async members(): Promise<{ data: MemberSummary[] }> {
    return { data: await this.staff.listMembers() };
  }

  @Get('members/seats')
  @RequirePermission('members.view')
  async seats(): Promise<{ data: StaffSeats }> {
    return { data: await this.staff.seats() };
  }

  @Patch('members/:id')
  @RequirePermission('members.edit')
  async updateMember(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: memberAccessSchema }) body: z.output<typeof memberAccessSchema>,
  ): Promise<{ data: MemberSummary }> {
    return { data: await this.staff.updateMemberAccess(id, body) };
  }

  @Delete('members/:id')
  @RequirePermission('members.remove')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeMember(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.staff.removeMember(id);
  }

  // ---- Roles ----

  @Get('roles')
  @RequirePermission('members.view')
  async roles(): Promise<{ data: RoleSummary[] }> {
    return { data: await this.staff.listRoles() };
  }

  @Post('roles')
  @RequirePermission('roles.manage')
  async createRole(
    @Body({ schema: roleRequestSchema }) body: z.output<typeof roleRequestSchema>,
  ): Promise<{ data: RoleSummary }> {
    return { data: await this.staff.createRole(body) };
  }

  @Patch('roles/:id')
  @RequirePermission('roles.manage')
  async updateRole(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: roleRequestSchema }) body: z.output<typeof roleRequestSchema>,
  ): Promise<{ data: RoleSummary }> {
    return { data: await this.staff.updateRole(id, body) };
  }

  @Delete('roles/:id')
  @RequirePermission('roles.manage')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteRole(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.staff.deleteRole(id);
  }

  // ---- Invitations ----

  @Get('invitations')
  @RequirePermission('members.view')
  async invitations(
    @Query({ schema: cursorQuerySchema }) query: z.output<typeof cursorQuerySchema>,
  ): Promise<{ data: InvitationSummary[] }> {
    return { data: await this.staff.listInvitations(query.limit) };
  }

  @Post('invitations')
  @RequirePermission('members.invite')
  @RequireActivePlan()
  async invite(
    @Body({ schema: invitationRequestSchema }) body: z.output<typeof invitationRequestSchema>,
  ): Promise<{ data: InvitationSummary }> {
    return { data: await this.staff.invite(body) };
  }

  @Delete('invitations/:id')
  @RequirePermission('members.invite')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revokeInvitation(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.staff.revokeInvitation(id);
  }

  // ---- Supervision (D67) ----

  @Get('staff/activity')
  @RequirePermission('staff.activity.view')
  async activity(
    @Query({ schema: activityQuerySchema }) query: z.output<typeof activityQuerySchema>,
  ): Promise<{ data: ActivityEntry[]; nextCursor: string | null }> {
    return this.supervision.activity(query);
  }

  @Get('staff/overview')
  @RequirePermission('staff.performance.view')
  async overview(): Promise<{ data: StaffOverviewEntry[] }> {
    return { data: await this.supervision.overview() };
  }

  // ---- Student devices (D20) ----

  @Get('students/:studentId/devices')
  @RequirePermission('students.device.view')
  async studentDevices(
    @Param('studentId', { schema: idSchema }) studentId: string,
  ): Promise<{ data: DeviceSummary[] }> {
    return { data: await this.devices.list(studentId) };
  }

  @Delete('students/:studentId/devices/:deviceId')
  @RequirePermission('students.device.remove')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeStudentDevice(
    @Param('studentId', { schema: idSchema }) studentId: string,
    @Param('deviceId', { schema: idSchema }) deviceId: string,
  ): Promise<void> {
    await this.devices.remove(studentId, deviceId);
  }
}
