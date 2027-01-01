import { Controller, Get, Query } from '@nestjs/common';
import { type ExplorePage, type ExploreQuery, exploreQuerySchema } from '@edu/shared';
import { Public } from '../../../common/auth/public.decorator.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { RateLimiter } from '../../../redis/rate-limiter.js';
import { DirectoryService } from '../application/directory.service.js';
import { PUBLIC_READS } from './public-read.controller.js';

/** Finding courses, books and teachers across the platform, for anyone (M9.3). */
@Controller('public/explore')
@Public()
export class ExploreController {
  constructor(
    private readonly directory: DirectoryService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get()
  async explore(
    @Query({ schema: exploreQuerySchema }) query: ExploreQuery,
  ): Promise<{ data: ExplorePage }> {
    await this.limiter.hit(PUBLIC_READS, requestContext.get()?.ip ?? 'unknown');
    return { data: await this.directory.explore(query) };
  }
}
