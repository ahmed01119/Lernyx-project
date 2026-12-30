import type { PhotoType } from '@edu/shared';

export const PHOTO_STORAGE = Symbol('PHOTO_STORAGE');

/**
 * Where public pictures are kept (M1.4): small, public, and never changed in place. Each picture
 * gets a new key, so its address can be cached for good. Locally a folder on disk; on servers a
 * public bucket behind the CDN implements the same port.
 */
export interface PhotoStorage {
  /** Stores the bytes under a new key of this workspace and returns the key. */
  save(workspaceId: string, bytes: Uint8Array, type: PhotoType): Promise<string>;
  /** Stores a copy of a picture under a new key of this workspace and returns the key. */
  copy(workspaceId: string, ref: string): Promise<string>;
  /** Public address of a stored picture. */
  url(ref: string): string;
  /** Deletes the picture; nothing happens if it is already gone. */
  remove(ref: string): Promise<void>;
}
