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
  Put,
} from '@nestjs/common';
import {
  type StudentNote,
  studentNotePinSchema,
  studentNoteSchema,
  type StudentPage,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { StudentPageService } from '../application/student-page.service.js';

const idSchema = z.uuid('INVALID');

/**
 * The student's page and the team's private notes (M4.4b, D94). Reading needs `students.view`;
 * writing notes `students.notes.manage` too.
 */
@Controller('workspace/students/:id')
@WorkspaceRoute()
export class StudentPageController {
  constructor(private readonly students: StudentPageService) {}

  @Get()
  @RequirePermission('students.view')
  async page(@Param('id', { schema: idSchema }) id: string): Promise<{ data: StudentPage }> {
    return { data: await this.students.page(id) };
  }

  @Get('notes')
  @RequirePermission('students.view')
  async notes(@Param('id', { schema: idSchema }) id: string): Promise<{ data: StudentNote[] }> {
    return { data: await this.students.listNotes(id) };
  }

  @Post('notes')
  @RequirePermission('students.view', 'students.notes.manage')
  async add(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: studentNoteSchema }) body: z.output<typeof studentNoteSchema>,
  ): Promise<{ data: StudentNote }> {
    return { data: await this.students.addNote(id, body.body) };
  }

  @Patch('notes/:noteId')
  @RequirePermission('students.view', 'students.notes.manage')
  async edit(
    @Param('id', { schema: idSchema }) id: string,
    @Param('noteId', { schema: idSchema }) noteId: string,
    @Body({ schema: studentNoteSchema }) body: z.output<typeof studentNoteSchema>,
  ): Promise<{ data: StudentNote }> {
    return { data: await this.students.editNote(id, noteId, body.body) };
  }

  @Put('notes/:noteId/pin')
  @RequirePermission('students.view', 'students.notes.manage')
  async pin(
    @Param('id', { schema: idSchema }) id: string,
    @Param('noteId', { schema: idSchema }) noteId: string,
    @Body({ schema: studentNotePinSchema }) body: z.output<typeof studentNotePinSchema>,
  ): Promise<{ data: StudentNote }> {
    return { data: await this.students.pinNote(id, noteId, body.pinned) };
  }

  @Delete('notes/:noteId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermission('students.view', 'students.notes.manage')
  async remove(
    @Param('id', { schema: idSchema }) id: string,
    @Param('noteId', { schema: idSchema }) noteId: string,
  ): Promise<void> {
    await this.students.deleteNote(id, noteId);
  }
}
