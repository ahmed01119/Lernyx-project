import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import type { PhotoType } from '@edu/shared';
import { API_PREFIX } from '../../../app.setup.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import type { PhotoStorage } from '../application/photo-storage.port.js';

const EXTENSIONS: Record<PhotoType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** `<workspace uuid>/<photo uuid>.<ext>`: anything else never reaches the disk (no path tricks). */
export const PHOTO_REF = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

/** Public pictures in `<MEDIA_STORAGE_DIR>/public` on the API's disk (local development). */
@Injectable()
export class LocalPhotoStorage implements PhotoStorage {
  private readonly root: string;

  constructor(@Inject(ENV) env: Env) {
    const base = isAbsolute(env.MEDIA_STORAGE_DIR)
      ? env.MEDIA_STORAGE_DIR
      : resolve(process.cwd(), env.MEDIA_STORAGE_DIR);
    this.root = join(base, 'public');
  }

  async save(workspaceId: string, bytes: Uint8Array, type: PhotoType): Promise<string> {
    const ref = `${workspaceId}/${randomUUID()}.${EXTENSIONS[type]}`;
    const path = this.pathOf(ref);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
    return ref;
  }

  async copy(workspaceId: string, ref: string): Promise<string> {
    const copy = `${workspaceId}/${randomUUID()}${extname(ref)}`;
    const path = this.pathOf(copy);
    await mkdir(dirname(path), { recursive: true });
    await copyFile(this.pathOf(ref), path);
    return copy;
  }

  url(ref: string): string {
    return `/${API_PREFIX}/public/photos/${ref}`;
  }

  async remove(ref: string): Promise<void> {
    await rm(this.pathOf(ref), { force: true });
  }

  pathOf(ref: string): string {
    if (!PHOTO_REF.test(ref)) throw new Error(`Invalid photo ref: ${ref}`);
    return join(this.root, ...ref.split('/'));
  }
}
