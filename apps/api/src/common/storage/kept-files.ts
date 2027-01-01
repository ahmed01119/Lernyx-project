import { mkdir, open, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { HttpStatus } from '@nestjs/common';
import {
  serveFile,
  StorageFileNotFoundError,
  StorageRangeNotSatisfiableError,
  type StorageDisk,
} from '@nestjs/storage';
import type { Request, Response } from 'express';
import type { Env } from '../../config/env.js';
import type { FarStorage } from './far-storage.module.js';

/** The two kinds of file, each with a folder on the disk and a prefix in the far storage. */
export const KEPT = {
  /** Private: lesson files, books, hand-ins, receipts, help pictures. */
  media: { folder: '.', prefix: 'media/', ref: /^[0-9a-f-]{36}\/[0-9a-f-]{36}$/ },
  /** Public pictures. */
  photos: {
    folder: 'public',
    prefix: 'public/',
    ref: /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/,
  },
} as const;
export type KeptKind = keyof typeof KEPT;

export const farKey = (kind: KeptKind, ref: string) => `${KEPT[kind].prefix}${ref}`;

export function keptFolder(env: Env, kind: KeptKind): string {
  const base = isAbsolute(env.MEDIA_STORAGE_DIR)
    ? env.MEDIA_STORAGE_DIR
    : resolve(process.cwd(), env.MEDIA_STORAGE_DIR);
  return resolve(base, KEPT[kind].folder);
}

const gone = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

/**
 * Files on the server's disk that later move to the far storage (M12.3, `FileMover`). A new file
 * always lands on the disk, so sending one never waits for another company. Whoever reads one does
 * not know where it is: the disk is asked first, then the far storage.
 */
export class KeptFiles {
  private readonly folder: string;

  constructor(
    env: Env,
    private readonly kind: KeptKind,
    private readonly far: FarStorage,
  ) {
    this.folder = keptFolder(env, kind);
  }

  /** On the disk. Anything but a key of ours is refused before it gets there (no path tricks). */
  pathOf(ref: string): string {
    if (!KEPT[this.kind].ref.test(ref)) throw new Error(`Invalid ${this.kind} ref: ${ref}`);
    const path = resolve(this.folder, ref);
    if (!path.startsWith(this.folder + sep)) throw new Error(`Outside the folder: ${ref}`);
    return path;
  }

  async size(ref: string): Promise<number> {
    try {
      return (await stat(this.pathOf(ref))).size;
    } catch (error) {
      if (!gone(error)) throw error;
    }
    try {
      return this.far ? (await this.far.stat(farKey(this.kind, ref))).size : 0;
    } catch (error) {
      if (error instanceof StorageFileNotFoundError) return 0;
      throw error;
    }
  }

  /** Up to `length` bytes from `offset`; fewer at the end of the file. */
  async read(ref: string, offset: number, length: number): Promise<Uint8Array> {
    let handle;
    try {
      handle = await open(this.pathOf(ref), 'r');
    } catch (error) {
      if (!gone(error) || !this.far) throw error;
      return this.readFar(this.far, ref, offset, length);
    }
    try {
      const buffer = new Uint8Array(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  async write(ref: string, bytes: Uint8Array): Promise<void> {
    const path = this.pathOf(ref);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, bytes);
  }

  /** The disk first: the mover looks there after it copies, and takes its copy back. */
  async remove(ref: string): Promise<void> {
    await rm(this.pathOf(ref), { force: true });
    await this.far?.delete(farKey(this.kind, ref));
  }

  /**
   * Answers with the file, whole or the part asked for. The caller has set the headers that say
   * what the file is; the far storage's own words about it are not passed on.
   */
  async send(
    ref: string,
    req: Request,
    res: Response,
    file: { contentType: string; fileName?: string; cacheControl: string },
  ): Promise<void> {
    const missing = await new Promise<boolean>((done, fail) => {
      // The folder is ours and may itself be under one whose name starts with a dot.
      const how = { cacheControl: false, dotfiles: 'allow' } as const;
      res.sendFile(this.pathOf(ref), how, (error?: Error) => {
        // Cut off half way: whoever asked has left.
        if (!error || res.headersSent) done(false);
        else if ((error as { status?: number }).status === 404) done(true);
        else fail(error);
      });
    });
    if (!missing) return;
    if (!this.far) {
      res.status(HttpStatus.NOT_FOUND).end();
      return;
    }
    const far = this.far;
    const typed = {
      stat: far.stat.bind(far),
      get: async (...args: Parameters<StorageDisk['get']>) => ({
        ...(await far.get(...args)),
        contentType: file.contentType,
      }),
    } as unknown as StorageDisk;
    const answer = await serveFile(typed, farKey(this.kind, ref), {
      req,
      res,
      disposition: 'inline',
      filename: file.fileName,
      cacheControl: file.cacheControl,
    });
    if (!answer) {
      res.end();
      return;
    }
    const { type, disposition, length } = answer.getHeaders();
    res.setHeader('Content-Type', type);
    if (disposition) res.setHeader('Content-Disposition', disposition);
    if (length !== undefined) res.setHeader('Content-Length', length);
    answer
      .getStream()
      .on('error', () => res.destroy())
      .pipe(res);
  }

  private async readFar(
    far: StorageDisk,
    ref: string,
    offset: number,
    length: number,
  ): Promise<Uint8Array> {
    if (length === 0) return new Uint8Array();
    try {
      const { body } = await far.get(farKey(this.kind, ref), {
        range: { start: offset, end: offset + length - 1 },
      });
      const parts: Buffer[] = [];
      for await (const part of body) parts.push(part as Buffer);
      return Buffer.concat(parts);
    } catch (error) {
      if (error instanceof StorageRangeNotSatisfiableError) return new Uint8Array();
      throw error;
    }
  }
}
