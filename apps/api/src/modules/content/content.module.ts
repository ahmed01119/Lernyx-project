import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module.js';
import { TaxonomyModule } from '../taxonomy/taxonomy.module.js';
import { WorkspacesModule } from '../workspaces/workspaces.module.js';
import { CoursesService } from './application/courses.service.js';
import { ContentRepository } from './infrastructure/content.repository.js';
import { CoursesController } from './interface/courses.controller.js';

// Content module (section 7.1, M1): courses, units, lessons; media, publishing and watching follow
// in later M1 steps.
@Module({
  imports: [AdminModule, TaxonomyModule, WorkspacesModule],
  controllers: [CoursesController],
  providers: [CoursesService, ContentRepository],
})
export class ContentModule {}
