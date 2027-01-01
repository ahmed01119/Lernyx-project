import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Controller, Get, HttpStatus, Param, Put, Req, Res } from '@nestjs/common';
import { UPLOAD_CHUNK_BYTES } from '@edu/shared';
import type { Request, Response } from 'express';
import { Public } from '../../../common/auth/public.decorator.js';
import { AppError } from '../../../common/errors/app-error.js';
import { FileScans } from '../application/file-scans.js';
import { LocalMediaStorage } from '../infrastructure/local-media-storage.js';
import { answerRefused } from './refused-file.js';

// A chunk may be a little larger than the client's chunk size; anything bigger is refused.
const MAX_CHUNK_BYTES = UPLOAD_CHUNK_BYTES * 2;

/**
 * The local stand-in for the storage's own upload and download addresses (D77). Requests carry
 * a signed, expiring token from the API instead of a session, like a signed storage URL.
 */
@Controller('media/local')
@Public()
export class LocalMediaController {
  /** Uploads in progress on this server; a second request for the same file waits its turn. */
  private readonly busy = new Set<string>();

  constructor(
    private readonly storage: LocalMediaStorage,
    private readonly scans: FileScans,
  ) {}

  /** Bytes received so far, to resume after a failed chunk. */
  @Get('upload/:token')
  async progress(@Param('token') token: string): Promise<{ data: { receivedBytes: number } }> {
    const claims = await this.uploadClaims(token);
    return { data: { receivedBytes: await this.storage.storedBytes(claims.ref) } };
  }

  /** Appends one chunk. `Upload-Offset` must equal the bytes already received. */
  @Put('upload/:token')
  async append(
    @Param('token') token: string,
    @Req() req: Request,
  ): Promise<{ data: { receivedBytes: number } }> {
    const claims = await this.uploadClaims(token);
    if (this.busy.has(claims.ref)) throw await this.offsetMismatch(claims.ref);
    this.busy.add(claims.ref);
    try {
      const received = await this.storage.storedBytes(claims.ref);
      if (Number(req.header('upload-offset')) !== received) {
        throw await this.offsetMismatch(claims.ref);
      }
      const allowed = Math.min(claims.sizeBytes - received, MAX_CHUNK_BYTES);
      const path = this.storage.pathOf(claims.ref);
      await mkdir(dirname(path), { recursive: true });
      let count = 0;
      const limit = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          count += chunk.length;
          if (count > allowed)
            done(new AppError('VALIDATION_FAILED', HttpStatus.PAYLOAD_TOO_LARGE));
          else done(null, chunk);
        },
      });
      try {
        await pipeline(req, limit, createWriteStream(path, { flags: 'a' }));
      } catch (error) {
        // Bytes written before the failure stay; the client asks for the offset and goes on.
        if (error instanceof AppError) throw error;
        throw await this.offsetMismatch(claims.ref);
      }
      return { data: { receivedBytes: await this.storage.storedBytes(claims.ref) } };
    } finally {
      this.busy.delete(claims.ref);
    }
  }

  /** Plays or opens a file; supports range requests (video seeking). */
  @Get('file/:token')
  async file(
    @Param('token') token: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const claims = await this.storage.verifyFile(token);
    if (!claims) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    // Videos are not scanned (D126, rule 8): only what the check of their content lets through.
    if (!claims.contentType.startsWith('video/')) {
      try {
        await this.scans.admit(claims.ref, claims.userId);
      } catch (error) {
        if (error instanceof AppError && answerRefused(error, req, res)) return;
        throw error;
      }
    }
    res.setHeader('Content-Type', claims.contentType);
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(claims.fileName)}`,
    );
    // The content was checked at upload; these keep the browser from treating it as anything else.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Browsers will not show a PDF inside a CSP sandbox; a checked PDF runs no page scripts anyway.
    if (claims.contentType === 'application/pdf') {
      res.removeHeader('Content-Security-Policy');
    } else {
      res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    }
    res.setHeader('Cache-Control', 'private, max-age=3600');
    await this.storage.send(claims, req, res);
  }

  private async uploadClaims(token: string) {
    const claims = await this.storage.verifyUpload(token);
    if (!claims) throw new AppError('UPLOAD_EXPIRED', HttpStatus.GONE);
    return claims;
  }

  private async offsetMismatch(ref: string): Promise<AppError> {
    return new AppError('UPLOAD_OFFSET_MISMATCH', HttpStatus.CONFLICT, {
      extensions: { receivedBytes: await this.storage.storedBytes(ref) },
    });
  }
}
