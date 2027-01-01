import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import {
  type ContinueItem,
  type CourseAccess,
  type FileLink,
  heartbeatSchema,
  type HeartbeatResult,
  type LearnLesson,
  type LibraryItem,
  type PlayTicket,
} from '@edu/shared';
import { z } from 'zod';
import { LibraryService } from '../application/library.service.js';
import { LearningService } from '../application/learning.service.js';

export const slugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-]+$/i, 'INVALID');
export const idSchema = z.uuid('INVALID');

/**
 * Watching a teacher's lessons (M1.5a), for any signed-in user: students see free lessons of live
 * courses and every lesson of courses they hold (M2.1b); the teacher's team sees every lesson as
 * a preview. No workspace header: the teacher's
 * address names the workspace.
 */
@Controller('learn/t/:slug')
export class LearnController {
  constructor(private readonly learning: LearningService) {}

  /** What the student holds for a course (M2.1b); null when nothing. */
  @Get('courses/:id/access')
  async courseAccess(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: CourseAccess | null }> {
    return { data: await this.learning.holding(slug, { kind: 'COURSE', id }) };
  }

  /** The same for a book (M2.2b). */
  @Get('books/:id/access')
  async bookAccess(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: CourseAccess | null }> {
    return { data: await this.learning.holding(slug, { kind: 'BOOK', id }) };
  }

  @Get('lessons/:id')
  async lesson(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: LearnLesson }> {
    return { data: await this.learning.lesson(slug, id) };
  }

  @Post('lessons/:id/complete')
  @HttpCode(HttpStatus.OK)
  async complete(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: HeartbeatResult }> {
    return { data: await this.learning.complete(slug, id) };
  }

  @Post('media/:id/play')
  @HttpCode(HttpStatus.OK)
  async play(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: PlayTicket }> {
    return { data: await this.learning.play(slug, id) };
  }

  @Get('media/:id/url')
  async documentUrl(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: FileLink }> {
    return { data: await this.learning.documentUrl(slug, id) };
  }

  @Post('sessions/:id/heartbeat')
  @HttpCode(HttpStatus.OK)
  async heartbeat(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: heartbeatSchema }) body: z.output<typeof heartbeatSchema>,
  ): Promise<{ data: HeartbeatResult }> {
    return { data: await this.learning.heartbeat(slug, id, body) };
  }
}

/** The signed-in student's own watching across teachers (M1.5b). */
@Controller('learn')
export class MyLearningController {
  constructor(
    private readonly learning: LearningService,
    private readonly library: LibraryService,
  ) {}

  /** Every course and book the student holds or held (M2.4a). */
  @Get('library')
  async mine(): Promise<{ data: LibraryItem[] }> {
    return { data: await this.library.mine() };
  }

  @Get('continue')
  async continueWatching(): Promise<{ data: ContinueItem[] }> {
    return { data: await this.learning.continueWatching() };
  }
}
