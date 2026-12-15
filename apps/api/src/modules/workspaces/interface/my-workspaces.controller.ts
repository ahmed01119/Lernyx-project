import { Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import type { InvitationSummary, WorkspaceSummary } from '@edu/shared';
import { z } from 'zod';
import { currentUserId } from '../application/acting-member.js';
import { StaffService } from '../application/staff.service.js';
import { TeacherApplicationService } from '../application/teacher-application.service.js';

const idSchema = z.uuid('INVALID');

/** The signed-in user's workspaces and the staff invitations sent to their verified email. */
@Controller('me')
export class MyWorkspacesController {
  constructor(
    private readonly applications: TeacherApplicationService,
    private readonly staff: StaffService,
  ) {}

  @Get('workspaces')
  async workspaces(): Promise<{ data: WorkspaceSummary[] }> {
    return { data: await this.applications.myWorkspaces(currentUserId()) };
  }

  @Get('invitations')
  async invitations(): Promise<{ data: InvitationSummary[] }> {
    return { data: await this.staff.myInvitations(currentUserId()) };
  }

  @Post('invitations/:id/accept')
  @HttpCode(HttpStatus.OK)
  async accept(@Param('id', { schema: idSchema }) id: string): Promise<{ data: WorkspaceSummary }> {
    return { data: await this.staff.acceptInvitation(currentUserId(), id) };
  }

  @Post('invitations/:id/decline')
  @HttpCode(HttpStatus.NO_CONTENT)
  async decline(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.staff.declineInvitation(currentUserId(), id);
  }
}
