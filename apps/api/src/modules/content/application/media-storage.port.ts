import type { ReadBytes } from '../domain/file-format.js';

export const MEDIA_STORAGE = Symbol('MEDIA_STORAGE');

/** What a storage needs to know about a file. */
export interface StoredFile {
  /** The file's key in the storage (`media_assets.provider_ref`). */
  ref: string;
  sizeBytes: number;
  contentType: string;
  fileName: string;
}

/**
 * Where lesson media is kept (D18, D77). Uploads go from the browser straight to the storage in
 * chunks (section 9.6); the API never carries the file. Locally this is a folder on disk; on
 * servers, files a day old move to an S3-compatible storage (M12.3a), and videos also get a copy at
 * Bunny Stream to play from (M12.3c, `VideoStreams`).
 */
export interface MediaStorage {
  /** Stored in `media_assets.provider`. */
  readonly provider: string;
  /** A new key for a file of this workspace. */
  newRef(workspaceId: string): string;
  /** Address the browser sends the chunks to. */
  uploadUrl(file: StoredFile): Promise<string>;
  /** Bytes received so far (0 before the first chunk). */
  storedBytes(ref: string): Promise<number>;
  /** Reads the stored bytes, to check the file's content. */
  reader(ref: string): ReadBytes;
  /** A short-lived address to play or open the file. */
  fileUrl(file: StoredFile, ttlSeconds: number): Promise<string>;
  /** Stores bytes made on the server (a book's sample pages) under a new key. */
  write(ref: string, bytes: Uint8Array): Promise<void>;
  /** Deletes the bytes; nothing happens if they are already gone. */
  remove(ref: string): Promise<void>;
}
