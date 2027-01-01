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
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ASSIGNMENT_LIMITS,
  type AssignmentDetail,
  assignmentSettingsSchema,
  type FileLink,
  type HandInItem,
  type HandInPage,
  handInQuerySchema,
  markHandInSchema,
  type StudentAssignment,
} from '@edu/shared';
import type { z } from 'zod';
import { idSchema, slugSchema } from '../../content/interface/learn.controller.js';
import { ForgetPublicPage } from '../../public-page/application/public-page.cache.js';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { AssignmentsService } from '../application/assignments.service.js';
import { HandInsService } from '../application/hand-ins.service.js';

/**
 * Assignments of the active workspace's courses (M3.5a). An assignment is a course outline item:
 * it is added, moved, released and deleted with the outline (courses controller); here are its
 * settings, with the same permissions as the outline.
 */
@Controller('workspace/assignments')
@WorkspaceRoute()
@UseInterceptors(ForgetPublicPage)
export class AssignmentsController {
  constructor(private readonly assignments: AssignmentsService) {}

  @Get(':id')
  @RequirePermission('content.course.view')
  async get(@Param('id', { schema: idSchema }) id: string): Promise<{ data: AssignmentDetail }> {
    return { data: await this.assignments.get(id) };
  }

  @Patch(':id')
  @RequirePermission('content.course.edit')
  async update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: assignmentSettingsSchema }) body: z.output<typeof assignmentSettingsSchema>,
  ): Promise<{ data: AssignmentDetail }> {
    return { data: await this.assignments.updateSettings(id, body) };
  }
}

/** Marking hand-ins (M3.5a), with the same permission as written answers. */
@Controller('workspace/hand-ins')
@WorkspaceRoute()
@RequirePermission('assessment.grade')
export class HandInsController {
  constructor(private readonly handIns: HandInsService) {}

  @Get()
  async queue(
    @Query({ schema: handInQuerySchema }) query: z.output<typeof handInQuerySchema>,
  ): Promise<{ data: HandInPage }> {
    return { data: await this.handIns.queue(query) };
  }

  @Put(':id')
  async mark(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: markHandInSchema }) body: z.output<typeof markHandInSchema>,
  ): Promise<{ data: HandInItem }> {
    return { data: await this.handIns.mark(id, body) };
  }

  @Get('files/:fileId')
  async file(@Param('fileId', { schema: idSchema }) fileId: string): Promise<{ data: FileLink }> {
    return { data: await this.handIns.teamFile(fileId) };
  }
}

/** A student's assignments with one teacher (M3.5a); the teacher's address names the workspace. */
@Controller('learn/t/:slug/assignments')
export class StudentAssignmentsController {
  constructor(private readonly handIns: HandInsService) {}

  @Get(':id')
  async page(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: StudentAssignment }> {
    return { data: await this.handIns.page(slug, id) };
  }

  /** `multipart/form-data`: 1 to 5 pictures or PDFs as `files`. */
  @Post(':id/hand-in')
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(
    FilesInterceptor('files', ASSIGNMENT_LIMITS.files, {
      limits: { fileSize: ASSIGNMENT_LIMITS.fileBytes, files: ASSIGNMENT_LIMITS.files, fields: 5 },
    }),
  )
  async handIn(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @UploadedFiles() files: { buffer: Buffer }[] | undefined,
  ): Promise<{ data: StudentAssignment }> {
    return {
      data: await this.handIns.handIn(
        slug,
        id,
        (files ?? []).map((f) => f.buffer),
      ),
    };
  }

  @Get(':id/files/:fileId')
  async file(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @Param('fileId', { schema: idSchema }) fileId: string,
  ): Promise<{ data: FileLink }> {
    return { data: await this.handIns.ownFile(slug, id, fileId) };
  }
}
