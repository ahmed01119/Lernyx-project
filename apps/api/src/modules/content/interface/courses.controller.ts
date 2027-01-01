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
  Query,
  UseInterceptors,
} from '@nestjs/common';
import {
  courseListQuerySchema,
  courseTeachersSchema,
  courseVersionSchema,
  lessonReleaseSchema,
  publishCourseSchema,
  createCourseSchema,
  createLessonSchema,
  outlineOrderSchema,
  unitSchema,
  updateCourseSchema,
  saveLessonTextSchema,
  updateLessonSchema,
  type CourseDetail,
  type CourseList,
  type LessonOutline,
  type LessonText,
} from '@edu/shared';
import { z } from 'zod';
import {
  RequireActivePlan,
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { ForgetPublicPage } from '../../public-page/application/public-page.cache.js';
import { CoursesService } from '../application/courses.service.js';

const idSchema = z.uuid('INVALID');

/**
 * Courses of the active workspace and their outline (M1.1). Viewing needs `content.course.view`;
 * every outline change needs `content.course.edit`. Adding content is blocked once the plan is past
 * its grace period (D26); editing and removing stay open.
 */
@Controller('workspace')
@WorkspaceRoute()
// Course changes can show on the public page (M1.4b): drop its cached answers.
@UseInterceptors(ForgetPublicPage)
export class CoursesController {
  constructor(private readonly courses: CoursesService) {}

  @Get('courses')
  @RequirePermission('content.course.view')
  async list(
    @Query({ schema: courseListQuerySchema }) query: z.output<typeof courseListQuerySchema>,
  ): Promise<{ data: CourseList }> {
    return { data: await this.courses.list(query) };
  }

  @Post('courses')
  @RequirePermission('content.course.create')
  @RequireActivePlan()
  async create(
    @Body({ schema: createCourseSchema }) body: z.output<typeof createCourseSchema>,
  ): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.create(body) };
  }

  @Get('courses/:id')
  @RequirePermission('content.course.view')
  async get(@Param('id', { schema: idSchema }) id: string): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.get(id) };
  }

  @Patch('courses/:id')
  @RequirePermission('content.course.edit')
  async update(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: updateCourseSchema }) body: z.output<typeof updateCourseSchema>,
  ): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.update(id, body) };
  }

  @Delete('courses/:id')
  @RequirePermission('content.course.delete')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Param('id', { schema: idSchema }) id: string): Promise<void> {
    await this.courses.remove(id);
  }

  /** A center's course: its teachers (M5.2, R3). */
  @Put('courses/:id/teachers')
  @RequirePermission('content.course.edit')
  async teachers(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: courseTeachersSchema }) body: z.output<typeof courseTeachersSchema>,
  ): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.setTeachers(id, body) };
  }

  /** The whole order of units and lessons; answers 409 OUTLINE_CHANGED when out of date. */
  @Put('courses/:id/outline')
  @RequirePermission('content.course.edit')
  async reorder(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: outlineOrderSchema }) body: z.output<typeof outlineOrderSchema>,
  ): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.reorder(id, body) };
  }

  // ---- Publishing (M1.3): `content.lesson.publish` ----

  /** Now or at `publishAt`. Going live is selling, so it needs a plan in force (D26). */
  @Post('courses/:id/publish')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('content.lesson.publish')
  @RequireActivePlan()
  async publish(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: publishCourseSchema }) body: z.output<typeof publishCourseSchema>,
  ): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.publish(id, body) };
  }

  @Post('courses/:id/unpublish')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('content.lesson.publish')
  async unpublish(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: courseVersionSchema }) body: z.output<typeof courseVersionSchema>,
  ): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.unpublish(id, body) };
  }

  @Post('courses/:id/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('content.lesson.publish')
  async archive(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: courseVersionSchema }) body: z.output<typeof courseVersionSchema>,
  ): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.archive(id, body) };
  }

  @Put('lessons/:id/release')
  @RequirePermission('content.lesson.publish')
  async releaseLesson(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: lessonReleaseSchema }) body: z.output<typeof lessonReleaseSchema>,
  ): Promise<{ data: LessonOutline }> {
    return { data: await this.courses.releaseLesson(id, body) };
  }

  // ---- Units ----

  @Post('courses/:id/units')
  @RequirePermission('content.course.edit')
  @RequireActivePlan()
  async addUnit(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: unitSchema }) body: z.output<typeof unitSchema>,
  ): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.addUnit(id, body.title) };
  }

  @Patch('units/:id')
  @RequirePermission('content.course.edit')
  async renameUnit(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: unitSchema }) body: z.output<typeof unitSchema>,
  ): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.renameUnit(id, body.title) };
  }

  @Delete('units/:id')
  @RequirePermission('content.course.edit')
  async removeUnit(@Param('id', { schema: idSchema }) id: string): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.removeUnit(id) };
  }

  // ---- Lessons ----

  @Post('courses/:id/lessons')
  @RequirePermission('content.course.edit')
  @RequireActivePlan()
  async addLesson(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: createLessonSchema }) body: z.output<typeof createLessonSchema>,
  ): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.addLesson(id, body) };
  }

  @Patch('lessons/:id')
  @RequirePermission('content.course.edit')
  async updateLesson(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: updateLessonSchema }) body: z.output<typeof updateLessonSchema>,
  ): Promise<{ data: LessonOutline }> {
    return { data: await this.courses.updateLesson(id, body) };
  }

  /** What the student's assistant explains it from (M10.4a). */
  @Get('lessons/:id/assistant-text')
  @RequirePermission('content.course.edit')
  async lessonText(@Param('id', { schema: idSchema }) id: string): Promise<{ data: LessonText }> {
    return { data: await this.courses.lessonText(id) };
  }

  @Put('lessons/:id/assistant-text')
  @RequirePermission('content.course.edit')
  async saveLessonText(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: saveLessonTextSchema }) body: z.output<typeof saveLessonTextSchema>,
  ): Promise<{ data: LessonOutline }> {
    return { data: await this.courses.saveLessonText(id, body) };
  }

  @Delete('lessons/:id')
  @RequirePermission('content.course.edit')
  async removeLesson(
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: CourseDetail }> {
    return { data: await this.courses.removeLesson(id) };
  }
}
