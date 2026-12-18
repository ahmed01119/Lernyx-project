import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { jwtVerify, SignJWT } from 'jose';
import { API_PREFIX } from '../../../app.setup.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import type { MediaStorage, StoredFile } from '../application/media-storage.port.js';
import type { ReadBytes } from '../domain/file-format.js';

const UPLOAD_AUDIENCE = 'lx-media-upload';
const FILE_AUDIENCE = 'lx-media-file';
const UPLOAD_TTL_SECONDS = 24 * 3600;
// `<workspace uuid>/<file uuid>`: anything else never reaches the disk (no path tricks).
const REF_PATTERN = /^[0-9a-f-]{36}\/[0-9a-f-]{36}$/;

export interface UploadClaims {
  ref: string;
  sizeBytes: number;
}

export interface FileClaims {
  ref: string;
  contentType: string;
  fileName: string;
}

/**
 * Lesson media in a folder on the API's disk (D77): for local development and a single server.
 * Upload and file addresses carry a signed, expiring token instead of the user's session, the way
 * Bunny Stream and S3 signed URLs do, so switching storage changes no other code.
 */
@Injectable()
export class LocalMediaStorage implements MediaStorage {
  readonly provider = 'LOCAL';
  private readonly root: string;
  private readonly key: Uint8Array;

  constructor(@Inject(ENV) env: Env) {
    this.root = isAbsolute(env.MEDIA_STORAGE_DIR)
      ? env.MEDIA_STORAGE_DIR
      : resolve(process.cwd(), env.MEDIA_STORAGE_DIR);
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
    const token = await new SignJWT({ ct: file.contentType, fn: file.fileName })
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
      };
    } catch {
      return null;
    }
  }

  pathOf(ref: string): string {
    if (!REF_PATTERN.test(ref)) throw new Error(`Invalid media ref: ${ref}`);
    return join(this.root, ...ref.split('/'));
  }

  async storedBytes(ref: string): Promise<number> {
    try {
      return (await stat(this.pathOf(ref))).size;
    } catch {
      return 0;
    }
  }

  reader(ref: string): ReadBytes {
    const path = this.pathOf(ref);
    return async (offset, length) => {
      const handle = await open(path, 'r');
      try {
        const buffer = new Uint8Array(length);
        const { bytesRead } = await handle.read(buffer, 0, length, offset);
        return buffer.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    };
  }

  async write(ref: string, bytes: Uint8Array): Promise<void> {
    const path = this.pathOf(ref);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }

  async remove(ref: string): Promise<void> {
    await rm(this.pathOf(ref), { force: true });
  }
}
