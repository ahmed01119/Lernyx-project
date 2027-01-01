import { Controller, Get, HttpStatus, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../../../common/auth/public.decorator.js';
import { AppError } from '../../../common/errors/app-error.js';
import { LocalPhotoStorage, PHOTO_REF } from '../infrastructure/local-photo-storage.js';

const TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/**
 * Serves public pictures from local storage (M1.4). A picture never changes under its address, so
 * browsers and the CDN may keep it for a year.
 */
@Controller('public/photos')
@Public()
export class PublicPhotosController {
  constructor(private readonly storage: LocalPhotoStorage) {}

  @Get(':workspaceId/:file')
  async photo(
    @Param('workspaceId') workspaceId: string,
    @Param('file') file: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const ref = `${workspaceId}/${file}`;
    if (!PHOTO_REF.test(ref)) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    const contentType = TYPES[file.split('.').pop()!];
    res.setHeader('Content-Type', contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    // Pictures are shown on other sites' previews too (WhatsApp, Facebook).
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    await this.storage.send(ref, contentType, req, res);
  }
}
