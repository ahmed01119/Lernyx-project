import { Body, Controller, Delete, Get, Put, Req, UseInterceptors } from '@nestjs/common';
import { PHOTO_MAX_BYTES, publicPageSchema, type PublicPageSettings } from '@edu/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import { HttpStatus } from '@nestjs/common';
import { AppError } from '../../../common/errors/app-error.js';
import {
  RequirePermission,
  WorkspaceRoute,
} from '../../workspaces/interface/workspace-route.decorator.js';
import { ForgetPublicPage } from '../application/public-page.cache.js';
import { PublicPageService } from '../application/public-page.service.js';

/** The teacher's public page settings (M1.4a), for `workspace.public_page.edit`. */
@Controller('workspace/public-page')
@WorkspaceRoute()
@RequirePermission('workspace.public_page.edit')
@UseInterceptors(ForgetPublicPage)
export class PublicPageController {
  constructor(private readonly page: PublicPageService) {}

  @Get()
  async get(): Promise<{ data: PublicPageSettings }> {
    return { data: await this.page.get() };
  }

  @Put()
  async save(
    @Body({ schema: publicPageSchema }) body: z.output<typeof publicPageSchema>,
  ): Promise<{ data: PublicPageSettings }> {
    return { data: await this.page.save(body) };
  }

  /** The photo's bytes as the request body (`image/jpeg`, `image/png` or `image/webp`). */
  @Put('photo')
  async photo(@Req() req: Request): Promise<{ data: PublicPageSettings }> {
    return { data: await this.page.setPhoto(await readLimited(req, PHOTO_MAX_BYTES)) };
  }

  @Delete('photo')
  async removePhoto(): Promise<{ data: PublicPageSettings }> {
    return { data: await this.page.removePhoto() };
  }
}

// Bodies up to this size are read to the end even when refused, so the browser gets the 413
// instead of a cut connection; anything larger is cut.
const DRAIN_BYTES = 8 * 1024 * 1024;

/** Reads the request body; refuses it when it passes `limit` bytes. */
export async function readLimited(req: Request, limit: number): Promise<Uint8Array> {
  if (Number(req.header('content-length') ?? 0) > DRAIN_BYTES) throw tooLarge(limit);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > DRAIN_BYTES) {
      req.destroy();
      break;
    }
    if (size <= limit) chunks.push(chunk);
  }
  if (size > limit) throw tooLarge(limit);
  return new Uint8Array(Buffer.concat(chunks));
}

function tooLarge(limit: number): AppError {
  return new AppError('PHOTO_TOO_LARGE', HttpStatus.PAYLOAD_TOO_LARGE, {
    extensions: { limitBytes: limit },
  });
}
