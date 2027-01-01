import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { FAR_STORAGE, type FarStorage } from '../common/storage/far-storage.module.js';
import { farKey, KEPT, keptFolder, type KeptKind } from '../common/storage/kept-files.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';

/** An upload's address works for 24 hours (LocalMediaStorage): after that nothing adds to a file. */
const SETTLED_MS = 25 * 3_600_000;
/** One run stops starting new files after this long; the next goes on from there. */
const RUN_MS = 20 * 60_000;

/**
 * Moves files from the server's disk to the far storage (M12.3), once they are a day old. Each is
 * read back and compared before the one on the disk goes. What was there before the storage was set
 * up moves the same way, so there is nothing to run by hand.
 */
@Injectable()
export class FileMover {
  private readonly logger = new Logger(FileMover.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(FAR_STORAGE) private readonly far: FarStorage,
  ) {}

  /** Returns how many files moved. A file that did not is left where it was, and fails the run. */
  async run(now = new Date()): Promise<number> {
    if (!this.far) return 0;
    const started = Date.now();
    let moved = 0;
    let failed = 0;
    for (const kind of Object.keys(KEPT) as KeptKind[]) {
      const root = keptFolder(this.env, kind);
      for (const folder of await names(root)) {
        for (const name of await names(join(root, folder))) {
          const ref = `${folder}/${name}`;
          if (!KEPT[kind].ref.test(ref)) continue;
          if (Date.now() - started > RUN_MS) return this.done(moved, failed);
          const path = join(root, folder, name);
          const info = await stat(path).catch(() => null);
          if (!info?.isFile() || now.getTime() - info.mtimeMs < SETTLED_MS) continue;
          try {
            if (await this.move(farKey(kind, ref), path, info.size)) moved++;
          } catch (error) {
            this.logger.error(`Could not move ${kind} ${ref}: ${String(error)}`);
            failed++;
            // The storage is most likely down; no use asking it for every file.
            if (failed >= 5) return this.done(moved, failed);
          }
        }
      }
    }
    return this.done(moved, failed);
  }

  private done(moved: number, failed: number): number {
    if (failed > 0) throw new Error(`Files that did not move: ${failed} (moved: ${moved})`);
    return moved;
  }

  private async move(key: string, path: string, size: number): Promise<boolean> {
    const far = this.far!;
    await far.put(key, createReadStream(path), {
      contentLength: size,
      contentType: 'application/octet-stream',
    });
    const [here, there] = await Promise.all([
      hashOf(createReadStream(path)),
      far.get(key).then((file) => hashOf(file.body)),
    ]).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return [null, null];
    });
    // Deleted by its owner meanwhile: the copy goes too.
    if (here === null || !(await stat(path).catch(() => null))) {
      await far.delete(key);
      return false;
    }
    if (here !== there) {
      await far.delete(key);
      throw new Error('the copy is not the same');
    }
    await rm(path, { force: true });
    return true;
  }
}

async function names(folder: string): Promise<string[]> {
  return readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  });
}

async function hashOf(stream: Readable): Promise<string> {
  const hash = createHash('sha256');
  for await (const part of stream) hash.update(part as Buffer);
  return hash.digest('hex');
}
