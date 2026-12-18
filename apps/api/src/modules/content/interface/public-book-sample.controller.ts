import { Controller, Get, HttpStatus, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../../../common/auth/public.decorator.js';
import { AppError } from '../../../common/errors/app-error.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { DatabaseService } from '../../../database/database.service.js';
import { RateLimiter } from '../../../redis/rate-limiter.js';
import { PublicReadService } from '../../public-page/application/public-read.service.js';
import {
  idSchema,
  PUBLIC_READS,
  slugSchema,
} from '../../public-page/interface/public-read.controller.js';
import { MediaService } from '../application/media.service.js';

/**
 * A published book's free sample, for anyone (M1.6b). The address on the page stays the same; each
 * visit is sent on to a freshly signed, short-lived file address, so a cached page never holds an
 * expired link. It lives here, not in the public page module, because signing needs the media
 * storage (the content module already depends on the public page module).
 */
@Controller('public/teachers')
@Public()
export class PublicBookSampleController {
  constructor(
    private readonly pages: PublicReadService,
    private readonly media: MediaService,
    private readonly database: DatabaseService,
    private readonly limiter: RateLimiter,
  ) {}

  @Get(':slug/books/:id/sample')
  async sample(
    @Param('slug', { schema: slugSchema }) slug: string,
    @Param('id', { schema: idSchema }) id: string,
    @Res() res: Response,
  ): Promise<void> {
    await this.limiter.hit(PUBLIC_READS, requestContext.get()?.ip ?? 'unknown');
    const { workspaceId, assetId } = await this.pages.bookSample(slug, id);
    const asset = await this.database.transaction((tx) => this.media.asset(tx, assetId), {
      workspaceId,
    });
    if (!asset) throw new AppError('BOOK_NOT_FOUND', HttpStatus.NOT_FOUND);
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(HttpStatus.FOUND, await this.media.fileUrl(asset));
  }
}
