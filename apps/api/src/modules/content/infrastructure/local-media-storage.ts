import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';
import type { Request, Response } from 'express';
import { API_PREFIX } from '../../../app.setup.js';
import { FAR_STORAGE, type FarStorage } from '../../../common/storage/far-storage.module.js';
import { KEPT, KeptFiles } from '../../../common/storage/kept-files.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import type { MediaStorage, StoredFile } from '../application/media-storage.port.js';
import type { ReadBytes } from '../domain/file-format.js';

const UPLOAD_AUDIENCE = 'lx-media-upload';
const FILE_AUDIENCE = 'lx-media-file';
const UPLOAD_TTL_SECONDS = 24 * 3600;
const REF_PATTERN = KEPT.media.ref;

export interface UploadClaims {
  ref: string;
  sizeBytes: number;
}

export interface FileClaims {
  ref: string;
  contentType: string;
  fileName: string;
  /** Who was given the address: a file's sender opens it before it is scanned (M12.3b). */
  userId?: string;
}

/**
 * Lesson media in a folder on the API's disk (D77), and in the far storage once a file is a day old
 * (M12.3). Upload and file addresses carry a signed, expiring token instead of the user's session.
 */
@Injectable()
export class LocalMediaStorage implements MediaStorage {
  readonly provider = 'LOCAL';
  private readonly files: KeptFiles;
  private readonly key: Uint8Array;

  constructor(@Inject(ENV) env: Env, @Inject(FAR_STORAGE) far: FarStorage) {
    this.files = new KeptFiles(env, 'media', far);
    // Its own key, derived from the token secret, so a media token is never an access token.
    this.key = createHash('sha256').update(`lx-media:${env.JWT_SECRET}`).digest();
  }

  newRef(workspaceId: string): string {
    return `${workspaceId}/${randomUUID()}`;
  }

  async uploadUrl(file: StoredFile): Promise<string> {
    const token = await new SignJWT({ size: file.sizeBytes })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(file.ref)
      .setAudience(UPLOAD_AUDIENCE)
      .setExpirationTime(`${UPLOAD_TTL_SECONDS}s`)
      .sign(this.key);
    return `/${API_PREFIX}/media/local/upload/${token}`;
  }

  async fileUrl(file: StoredFile, ttlSeconds: number): Promise<string> {
    const token = await new SignJWT({
      ct: file.contentType,
      fn: file.fileName,
      by: requestContext.get()?.userId,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(file.ref)
      .setAudience(FILE_AUDIENCE)
      .setExpirationTime(`${ttlSeconds}s`)
      .sign(this.key);
    return `/${API_PREFIX}/media/local/file/${token}`;
  }

  /** The upload a token allows, or null when it is invalid or expired. */
  async verifyUpload(token: string): Promise<UploadClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, { audience: UPLOAD_AUDIENCE });
      if (!payload.sub || !REF_PATTERN.test(payload.sub) || typeof payload['size'] !== 'number') {
        return null;
      }
      return { ref: payload.sub, sizeBytes: payload['size'] };
    } catch {
      return null;
    }
  }

  async verifyFile(token: string): Promise<FileClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, { audience: FILE_AUDIENCE });
      if (!payload.sub || !REF_PATTERN.test(payload.sub)) return null;
      return {
        ref: payload.sub,
        contentType: String(payload['ct']),
        fileName: String(payload['fn']),
        userId: typeof payload['by'] === 'string' ? payload['by'] : undefined,
      };
    } catch {
      return null;
    }
  }

  /** Where chunks of an upload are added. */
  pathOf(ref: string): string {
    return this.files.pathOf(ref);
  }

  send(claims: FileClaims, req: Request, res: Response): Promise<void> {
    return this.files.send(claims.ref, req, res, {
      contentType: claims.contentType,
      fileName: claims.fileName,
      cacheControl: 'private, max-age=3600',
    });
  }

  storedBytes(ref: string): Promise<number> {
    return this.files.size(ref);
  }

  reader(ref: string): ReadBytes {
    return (offset, length) => this.files.read(ref, offset, length);
  }

  write(ref: string, bytes: Uint8Array): Promise<void> {
    return this.files.write(ref, bytes);
  }

  remove(ref: string): Promise<void> {
    return this.files.remove(ref);
  }
}
