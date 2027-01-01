import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type { PhotoType } from '@edu/shared';
import type { Request, Response } from 'express';
import { API_PREFIX } from '../../../app.setup.js';
import { FAR_STORAGE, type FarStorage } from '../../../common/storage/far-storage.module.js';
import { KEPT, KeptFiles } from '../../../common/storage/kept-files.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import type { PhotoStorage } from '../application/photo-storage.port.js';

const EXTENSIONS: Record<PhotoType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export const PHOTO_REF = KEPT.photos.ref;

/** Public pictures in `<MEDIA_STORAGE_DIR>/public`, and in the far storage after a day (M12.3). */
@Injectable()
export class LocalPhotoStorage implements PhotoStorage {
  private readonly files: KeptFiles;

  constructor(@Inject(ENV) env: Env, @Inject(FAR_STORAGE) far: FarStorage) {
    this.files = new KeptFiles(env, 'photos', far);
  }

  async save(workspaceId: string, bytes: Uint8Array, type: PhotoType): Promise<string> {
    const ref = `${workspaceId}/${randomUUID()}.${EXTENSIONS[type]}`;
    await this.files.write(ref, bytes);
    return ref;
  }

  async copy(workspaceId: string, ref: string): Promise<string> {
    const copy = `${workspaceId}/${randomUUID()}${extname(ref)}`;
    await this.files.write(copy, await this.files.read(ref, 0, await this.files.size(ref)));
    return copy;
  }

  url(ref: string): string {
    return `/${API_PREFIX}/public/photos/${ref}`;
  }

  remove(ref: string): Promise<void> {
    return this.files.remove(ref);
  }

  send(ref: string, contentType: string, req: Request, res: Response): Promise<void> {
    // A picture never changes under its address.
    const cacheControl = 'public, max-age=31536000, immutable';
    return this.files.send(ref, req, res, { contentType, cacheControl });
  }
}
