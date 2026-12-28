import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  UseInterceptors,
} from '@nestjs/common';
import {
  type InvitationSummary,
  type PublicTeacherSetting,
  publicTeachersSchema,
  teacherInvitationSchema,
  type TeacherDetail,
  type TeacherList,
  teacherProfileSchema,
} from '@edu/shared';
import { z } from 'zod';
import { ForgetPublicPage } from '../../public-page/application/public-page.cache.js';
import { CenterTeachersService } from '../application/center-teachers.service.js';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from './workspace-route.decorator.js';

const idSchema = z.uuid('INVALID');

/** A center's teachers (M5.2, D97), for holders of `centers.teacher.manage`. */
@Controller('workspace/teachers')
@WorkspaceRoute()
@RequirePermission('centers.teacher.manage')
@UseInterceptors(ForgetPublicPage)
export class CenterTeachersController {
  constructor(private readonly teachers: CenterTeachersService) {}

  @Get()
  async list(): Promise<{ data: TeacherList }> {
    return { data: await this.teachers.list() };
  }

  /** The teachers on the center's public page, in order (M5.4a). */
  @Get('on-page')
  @RequirePermission('workspace.public_page.edit')
  async onPage(): Promise<{ data: PublicTeacherSetting[] }> {
    return { data: await this.teachers.onPage() };
  }

  @Put('on-page')
  @RequirePermission('workspace.public_page.edit')
  async setOnPage(
    @Body({ schema: publicTeachersSchema }) body: z.output<typeof publicTeachersSchema>,
  ): Promise<{ data: PublicTeacherSetting[] }> {
    return { data: await this.teachers.setOnPage(body) };
  }

  @Post()
  @RequireActivePlan()
  async invite(
    @Body({ schema: teacherInvitationSchema }) body: z.output<typeof teacherInvitationSchema>,
  ): Promise<{ data: InvitationSummary }> {
    return { data: await this.teachers.invite(body) };
  }

  @Post('invitations/:id/revoke')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.teachers.revokeInvitation(id);
  }

  @Get(':memberId')
  async detail(
    @Param('memberId', { schema: idSchema }) memberId: string,
  ): Promise<{ data: TeacherDetail }> {
    return { data: await this.teachers.detail(memberId) };
  }

  @Patch(':memberId')
  async update(
    @Param('memberId', { schema: idSchema }) memberId: string,
    @Body({ schema: teacherProfileSchema }) body: z.output<typeof teacherProfileSchema>,
  ): Promise<{ data: TeacherDetail }> {
    return { data: await this.teachers.updateProfile(memberId, body) };
  }

  @Post(':memberId/suspend')
  @HttpCode(HttpStatus.OK)
  async suspend(
    @Param('memberId', { schema: idSchema }) memberId: string,
  ): Promise<{ data: TeacherDetail }> {
    return { data: await this.teachers.suspend(memberId) };
  }

  @Post(':memberId/restore')
  @HttpCode(HttpStatus.OK)
  @RequireActivePlan()
  async restore(
    @Param('memberId', { schema: idSchema }) memberId: string,
  ): Promise<{ data: TeacherDetail }> {
    return { data: await this.teachers.restore(memberId) };
  }
}
