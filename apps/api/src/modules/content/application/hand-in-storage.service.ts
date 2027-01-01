import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Tx } from '../../../database/database.service.js';
import { FileScans } from './file-scans.js';
import { MediaRepository } from '../infrastructure/media.repository.js';
import { MEDIA_STORAGE, type MediaStorage, type StoredFile } from './media-storage.port.js';
import { stored } from './media.service.js';

/** How long the address of a hand-in's file works. */
const HAND_IN_URL_SECONDS = 15 * 60;

/**
 * Files students hand in for assignments (M3.5a). They are kept as files of the teacher's
 * workspace, so they count in its storage (D87 decision 7), but belong to no lesson: the
 * assessment module links them to the hand-in. Every method runs in the caller's transaction.
 */
@Injectable()
export class HandInStorage {
  private readonly logger = new Logger(HandInStorage.name);

  constructor(
    private readonly media: MediaRepository,
    private readonly scans: FileScans,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
  ) {}

  /**
   * Stores the bytes, then records them as a ready file of the workspace: a reader never finds a
   * row without its bytes. If the transaction fails, pass `ref` to `removeBytes`.
   */
  async store(
    tx: Tx,
    input: {
      workspaceId: string;
      userId: string;
      fileName: string;
      contentType: string;
      bytes: Uint8Array;
    },
  ): Promise<{ id: string; ref: string }> {
    const ref = this.storage.newRef(input.workspaceId);
    await this.storage.write(ref, input.bytes);
    const row = await this.media.insertAsset(tx, {
      workspaceId: input.workspaceId,
      kind: 'DOCUMENT',
      provider: this.storage.provider,
      providerRef: ref,
      fileName: input.fileName,
      contentType: input.contentType,
      sizeBytes: input.bytes.length,
      createdByUserId: input.userId,
    });
    await this.media.updateAsset(tx, row.id, { status: 'READY', readyAt: new Date() });
    await this.scans.add(tx, {
      ref,
      workspaceId: input.workspaceId,
      senderUserId: input.userId,
      fileName: input.fileName,
    });
    return { id: row.id, ref };
  }

  /** Name, type and size of these files, by id. Removed ones are left out. */
  async describe(tx: Tx, ids: string[]): Promise<Map<string, StoredFile>> {
    const result = new Map<string, StoredFile>();
    for (const id of new Set(ids)) {
      const asset = await this.media.findAsset(tx, id);
      if (asset) result.set(id, stored(asset));
    }
    return result;
  }

  /** A short-lived address to open one file; undefined when it is gone. */
  async url(tx: Tx, id: string): Promise<string | undefined> {
    const asset = await this.media.findAsset(tx, id);
    return asset && this.storage.fileUrl(stored(asset), HAND_IN_URL_SECONDS);
  }

  /** Marks files as removed; returns their keys for `removeBytes` after the commit. */
  release(tx: Tx, ids: string[]): Promise<string[]> {
    return this.media.release(tx, ids);
  }

  /** Deletes stored bytes. A failure is logged, not thrown: the rows are already gone. */
  async removeBytes(refs: string[]): Promise<void> {
    for (const ref of refs) {
      await this.storage.remove(ref).catch((error: unknown) => {
        this.logger.warn(`Could not delete hand-in file ${ref}: ${String(error)}`);
      });
    }
  }
}
