import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Tx } from '../../../database/database.service.js';
import { FileScans } from '../../content/application/file-scans.js';
import { MEDIA_STORAGE, type MediaStorage } from '../../content/application/media-storage.port.js';

/** How long the address of a help picture works. */
const PICTURE_URL_SECONDS = 15 * 60;

/**
 * The bytes of help pictures (M4.3), kept in the media storage with no media file row, so they
 * are not counted in the teacher's storage (D91). The message row holds the key and the size.
 */
@Injectable()
export class HelpPictureStore {
  private readonly logger = new Logger(HelpPictureStore.name);

  constructor(
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    private readonly scans: FileScans,
  ) {}

  /** Writes the bytes under a new key of the workspace; returns the key. */
  async write(
    tx: Tx,
    workspaceId: string,
    senderUserId: string,
    bytes: Uint8Array,
  ): Promise<string> {
    const ref = this.storage.newRef(workspaceId);
    await this.storage.write(ref, bytes);
    await this.scans.add(tx, { ref, workspaceId, senderUserId });
    return ref;
  }

  url(ref: string, sizeBytes: number): Promise<string> {
    return this.storage.fileUrl(
      { ref, sizeBytes, contentType: 'image/jpeg', fileName: 'picture.jpg' },
      PICTURE_URL_SECONDS,
    );
  }

  /** Deletes stored bytes. A failure is logged, not thrown: the rows no longer point to them. */
  async remove(refs: string[]): Promise<void> {
    for (const ref of refs) {
      await this.storage.remove(ref).catch((error: unknown) => {
        this.logger.warn(`Could not delete help picture ${ref}: ${String(error)}`);
      });
    }
  }
}
