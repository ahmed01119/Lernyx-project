import { Controller, Get, Param, Query } from '@nestjs/common';
import type {
  PublicBook,
  PublicBundle,
  PublicCenter,
  PublicCourse,
  PublicReviewPage,
  PublicTeacher,
} from '@edu/shared';
import { z } from 'zod';
import { Public } from '../../../common/auth/public.decorator.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { PublicReadService } from '../application/public-read.service.js';

export const slugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-]+$/i, 'INVALID');
export const idSchema = z.uuid('INVALID');

/** Generous for people, low enough to slow down scraping (section 14.1). */
export const PUBLIC_READS: RateLimit = { name: 'public-read-ip', limit: 240, windowSeconds: 60 };

/** Teacher pages and their courses, for anyone (M1.4b). */
@Controller('public/teachers')
@Public()
export class PublicReadController {
  constructor(
    private readonly pages: PublicReadService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get(':slug')
  async teacher(
    @Param('slug', { schema: slugSchema }) slug: string,
  ): Promise<{ data: PublicTeacher }> {
    await this.limit();
    return { data: await this.pages.teacher(slug) };
  }

  @Get(':slug/courses/:id')
  async course(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: PublicCourse }> {
    await this.limit();
    return { data: await this.pages.course(slug, id) };
  }

  /** The written ratings after `cursor` (M2.4c). */
  @Get(':slug/courses/:id/reviews')
  async reviews(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @Query({ schema: z.object({ cursor: idSchema }) }) query: { cursor: string },
  ): Promise<PublicReviewPage> {
    await this.limit();
    return this.pages.courseReviews(slug, id, query.cursor);
  }

  @Get(':slug/books/:id')
  async book(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: PublicBook }> {
    await this.limit();
    return { data: await this.pages.book(slug, id) };
  }

  /** A bundle's page (M8.2). */
  @Get(':slug/bundles/:id')
  async bundle(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: PublicBundle }> {
    await this.limit();
    return { data: await this.pages.bundle(slug, id) };
  }

  private async limit(): Promise<void> {
    await this.limiter.hit(PUBLIC_READS, requestContext.get()?.ip ?? 'unknown');
  }
}

/**
 * A center's page, /c/:slug (M5.4a). Its course and book pages are read through the teacher
 * routes above, by the same address.
 */
@Controller('public/centers')
@Public()
export class PublicCentersController {
  constructor(
    private readonly pages: PublicReadService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get(':slug')
  async center(
    @Param('slug', { schema: slugSchema }) slug: string,
  ): Promise<{ data: PublicCenter }> {
    await this.limiter.hit(PUBLIC_READS, requestContext.get()?.ip ?? 'unknown');
    return { data: await this.pages.center(slug) };
  }
}
