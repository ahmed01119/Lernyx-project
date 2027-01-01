import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  type AdminReview,
  adminReviewsQuerySchema,
  decideReviewSchema,
  type MyRating,
  replyReviewSchema,
  reportReviewSchema,
  saveReviewSchema,
  type TeamReview,
  teamReviewsQuerySchema,
  type TeamReviewSummary,
} from '@edu/shared';
import { z } from 'zod';
import { AdminRoute } from '../../identity/interface/admin.guard.js';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { MyReviewService } from '../application/my-review.service.js';
import { ReviewsService } from '../application/reviews.service.js';

const idSchema = z.uuid('INVALID');
const slugSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9-]+$/i, 'INVALID');

/** The signed-in student's own rating of a course (M2.4c). */
@Controller('learn/t/:slug/courses/:id/review')
export class MyReviewController {
  constructor(private readonly reviews: MyReviewService) {}

  @Get()
  async mine(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<{ data: MyRating }> {
    return { data: await this.reviews.mine(slug, id) };
  }

  @Put()
  async save(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: saveReviewSchema }) body: z.output<typeof saveReviewSchema>,
  ): Promise<{ data: MyRating }> {
    return { data: await this.reviews.save(slug, id, body) };
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
  ): Promise<void> {
    await this.reviews.remove(slug, id);
  }
}

/** Reading, answering and reporting ratings: the owner, and staff given `reviews.reply`. */
@Controller('workspace/reviews')
@WorkspaceRoute()
@RequirePermission('reviews.reply')
export class TeamReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  async list(
    @Query({ schema: teamReviewsQuerySchema }) query: z.output<typeof teamReviewsQuerySchema>,
  ): Promise<{ data: TeamReview[]; nextCursor: string | null }> {
    return this.reviews.list(query);
  }

  @Get('summary')
  async summary(): Promise<{ data: TeamReviewSummary }> {
    return { data: await this.reviews.summary() };
  }

  @Put(':id/reply')
  async reply(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: replyReviewSchema }) body: z.output<typeof replyReviewSchema>,
  ): Promise<{ data: TeamReview }> {
    return { data: await this.reviews.reply(id, body) };
  }

  @Post(':id/report')
  @HttpCode(HttpStatus.OK)
  async report(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: reportReviewSchema }) body: z.output<typeof reportReviewSchema>,
  ): Promise<{ data: TeamReview }> {
    return { data: await this.reviews.report(id, body) };
  }
}

/** Reported ratings, for the Super Admin. */
@Controller('admin/reviews')
@AdminRoute()
export class AdminReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  async list(
    @Query({ schema: adminReviewsQuerySchema }) query: z.output<typeof adminReviewsQuerySchema>,
  ): Promise<{ data: AdminReview[]; nextCursor: string | null }> {
    return this.reviews.reported(query);
  }

  /** Reports waiting for an answer, for the menu. */
  @Get('summary')
  async summary(): Promise<{ data: { open: number } }> {
    return { data: { open: await this.reviews.openReports() } };
  }

  @Post(':id/decide')
  @HttpCode(HttpStatus.OK)
  async decide(
    @Param('id', { schema: idSchema }) id: string,
    @Body({ schema: decideReviewSchema }) body: z.output<typeof decideReviewSchema>,
  ): Promise<{ data: AdminReview }> {
    return { data: await this.reviews.decide(id, body) };
  }
}
