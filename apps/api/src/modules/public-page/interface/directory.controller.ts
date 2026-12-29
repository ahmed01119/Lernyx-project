import { Controller, Get, Header, Query } from '@nestjs/common';
import { directoryQuerySchema, type DirectoryQuery, type TeacherDirectory } from '@edu/shared';
import { DirectoryService } from '../application/directory.service.js';

/** The signed-in student's teacher directory (D102). */
@Controller('learn/teachers')
export class DirectoryController {
  constructor(private readonly directory: DirectoryService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  async list(
    @Query({ schema: directoryQuerySchema }) query: DirectoryQuery,
  ): Promise<{ data: TeacherDirectory }> {
    return { data: await this.directory.list(query) };
  }
}
