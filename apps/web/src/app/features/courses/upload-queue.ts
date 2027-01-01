import { isPlatformBrowser } from '@angular/common';
import { computed, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import {
  MEDIA_RULES,
  type MediaKind,
  mediaKindOf,
  type MediaSummary,
  type UploadTicket,
} from '@edu/shared';
import { Subject } from 'rxjs';
import { toApiError } from '../../core/api/api-error';
import { MediaApi } from './media.api';

export type UploadState = 'uploading' | 'checking' | 'done' | 'failed' | 'cancelled';

/**
 * Where an upload is opened and finished. Lesson files use the media endpoints; a book's PDF
 * (M1.6) its own, with `lessonId` set to `book:<id>` so pages find their uploads.
 */
export interface UploadEnds {
  start(file: File): Promise<UploadTicket>;
  complete(mediaId: string): Promise<unknown>;
}

export interface Upload {
  key: number;
  /** The lesson, or `book:<id>` for a book's PDF. */
  lessonId: string;
  kind: MediaKind;
  fileName: string;
  sizeBytes: number;
  sentBytes: number;
  state: UploadState;
  /** Translation key of the failure. */
  errorKey: string | null;
}

/** Attempts per chunk before giving up (network drops, a server restart). */
const ATTEMPTS = 4;

/**
 * Uploads in progress, kept outside the page so they go on while the teacher moves around the
 * course. Files go in chunks to the storage address; a failed chunk is resumed from the bytes the
 * storage already holds, then the API checks the finished file.
 */
@Injectable({ providedIn: 'root' })
export class UploadQueue {
  private readonly api = inject(MediaApi);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private nextKey = 1;
  /** Uploads not yet finished; `abort` stops the chunk in flight. */
  private readonly running = new Map<number, { mediaId?: string; abort?: () => void }>();
  private readonly ends = new Map<number, UploadEnds>();

  readonly uploads = signal<Upload[]>([]);
  readonly active = computed(() =>
    this.uploads().some((u) => u.state === 'uploading' || u.state === 'checking'),
  );
  /** A file is ready (or was refused): the page updates the lesson's list. */
  readonly finished = new Subject<{ lessonId: string; media: MediaSummary | null }>();

  constructor() {
    if (this.browser) {
      window.addEventListener('beforeunload', (event) => {
        if (this.active()) event.preventDefault();
      });
    }
  }

  forLesson(lessonId: string): Upload[] {
    return this.uploads().filter((u) => u.lessonId === lessonId && u.state !== 'done');
  }

  /** Checks the file on this side first (type, size); returns the error key, or null. */
  check(file: File, kind: MediaKind): string | null {
    if (mediaKindOf(file.name) !== kind) return `media.wrongType.${kind}`;
    if (file.size === 0) return 'media.empty_file';
    if (file.size > MEDIA_RULES[kind].maxBytes) return `media.tooLarge.${kind}`;
    return null;
  }

  add(lessonId: string, kind: MediaKind, file: File, ends?: UploadEnds): void {
    const upload: Upload = {
      key: this.nextKey++,
      lessonId,
      kind,
      fileName: file.name,
      sizeBytes: file.size,
      sentBytes: 0,
      state: 'uploading',
      errorKey: null,
    };
    this.uploads.update((list) => [...list, upload]);
    this.running.set(upload.key, {});
    if (ends) this.ends.set(upload.key, ends);
    void this.run(upload.key, file);
  }

  async cancel(key: number): Promise<void> {
    const run = this.running.get(key);
    run?.abort?.();
    this.running.delete(key);
    this.patch(key, { state: 'cancelled' });
    if (run?.mediaId) await this.api.remove(run.mediaId).catch(() => undefined);
    this.dismiss(key);
  }

  dismiss(key: number): void {
    this.ends.delete(key);
    this.uploads.update((list) => list.filter((u) => u.key !== key));
  }

  private async run(key: number, file: File): Promise<void> {
    const upload = this.uploads().find((u) => u.key === key)!;
    const ends = this.ends.get(key);
    try {
      const ticket = ends
        ? await ends.start(file)
        : await this.api.start(upload.lessonId, upload.kind, file);
      const run = this.running.get(key);
      if (!run) {
        // Cancelled while the upload was being opened.
        await this.api.remove(ticket.media.id).catch(() => undefined);
        return;
      }
      run.mediaId = ticket.media.id;

      let offset = 0;
      while (offset < file.size) {
        if (!this.running.has(key)) return;
        offset = await this.sendWithRetry(key, ticket.uploadUrl, file, offset, ticket.chunkBytes);
      }
      if (!this.running.has(key)) return;
      this.patch(key, { state: 'checking', sentBytes: file.size });
      let media: MediaSummary = ticket.media;
      if (ends) await ends.complete(ticket.media.id);
      else media = await this.api.complete(ticket.media.id);
      this.running.delete(key);
      this.patch(key, { state: 'done' });
      this.finished.next({ lessonId: upload.lessonId, media });
      this.dismiss(key);
    } catch (error) {
      const run = this.running.get(key);
      if (!run) return;
      this.running.delete(key);
      const code = toApiError(error).code;
      if (code === 'MEDIA_INVALID_FILE') {
        // The API keeps the refused file in the lesson's list with its reason; no second row.
        this.dismiss(key);
        this.finished.next({ lessonId: upload.lessonId, media: null });
        return;
      }
      // Anything else leaves a half-sent file: drop it, the teacher uploads again.
      if (run.mediaId) void this.api.remove(run.mediaId).catch(() => undefined);
      this.patch(key, { state: 'failed', errorKey: `errors.${code}` });
    }
  }

  /** Sends one chunk, retrying from the storage's real position; returns the new offset. */
  private async sendWithRetry(
    key: number,
    uploadUrl: string,
    file: File,
    offset: number,
    chunkBytes: number,
  ): Promise<number> {
    let from = offset;
    for (let attempt = 1; ; attempt++) {
      const chunk = file.slice(from, Math.min(from + chunkBytes, file.size));
      try {
        return await new Promise<number>((resolve, reject) => {
          const request = this.api
            .sendChunk(uploadUrl, from, chunk, (sent) =>
              this.patch(key, { sentBytes: from + sent }),
            )
            .subscribe({ next: resolve, error: reject });
          const run = this.running.get(key);
          if (run) {
            run.abort = () => {
              request.unsubscribe();
              reject(new Error('cancelled'));
            };
          }
        });
      } catch (error) {
        if (!this.running.has(key) || attempt >= ATTEMPTS) throw error;
        await new Promise((r) => setTimeout(r, 1000 * attempt));
        // The storage may hold part of the chunk, or all of it: continue from what it has.
        from = await this.api.received(uploadUrl).catch(() => from);
      }
    }
  }

  private patch(key: number, change: Partial<Upload>): void {
    this.uploads.update((list) => list.map((u) => (u.key === key ? { ...u, ...change } : u)));
  }
}
