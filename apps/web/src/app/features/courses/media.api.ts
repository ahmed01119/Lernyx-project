import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { MediaKind, MediaSummary, MediaUrl, StorageUsage, UploadTicket } from '@edu/shared';
import { firstValueFrom, Observable } from 'rxjs';
import { API } from '../../core/api/api-error';

/** Calls of the lesson media endpoints (M1.2) and the chunk uploads to the storage address. */
@Injectable({ providedIn: 'root' })
export class MediaApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace`;

  start(lessonId: string, kind: MediaKind, file: File): Promise<UploadTicket> {
    return this.data(
      this.http.post<{ data: UploadTicket }>(`${this.base}/lessons/${lessonId}/media`, {
        kind,
        fileName: file.name,
        sizeBytes: file.size,
      }),
    );
  }

  complete(mediaId: string): Promise<MediaSummary> {
    return this.data(
      this.http.post<{ data: MediaSummary }>(`${this.base}/media/${mediaId}/complete`, {}),
    );
  }

  async remove(mediaId: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.base}/media/${mediaId}`));
  }

  url(mediaId: string): Promise<MediaUrl> {
    return this.data(this.http.get<{ data: MediaUrl }>(`${this.base}/media/${mediaId}/url`));
  }

  usage(): Promise<StorageUsage> {
    return this.data(this.http.get<{ data: StorageUsage }>(`${this.base}/media/usage`));
  }

  /** Bytes the storage holds so far, to resume. */
  async received(uploadUrl: string): Promise<number> {
    const res = await firstValueFrom(this.http.get<{ data: { receivedBytes: number } }>(uploadUrl));
    return res.data.receivedBytes;
  }

  /** Sends one chunk; `onSent` reports bytes of this chunk sent so far. */
  /**
   * Sends one piece at `offset`; emits the bytes the storage holds after it. Plain XHR, because
   * the app's HttpClient uses fetch, which reports no upload progress. Failures arrive as
   * HttpErrorResponse, like every other call, so `toApiError` reads them.
   */
  sendChunk(
    uploadUrl: string,
    offset: number,
    chunk: Blob,
    onSent: (bytes: number) => void,
  ): Observable<number> {
    return new Observable<number>((subscriber) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', uploadUrl);
      xhr.setRequestHeader('Upload-Offset', String(offset));
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.responseType = 'json';
      xhr.upload.onprogress = (event) => onSent(event.loaded);
      xhr.onload = () => {
        const body = xhr.response as { data?: { receivedBytes: number } } | null;
        if (xhr.status >= 200 && xhr.status < 300 && body?.data) {
          subscriber.next(body.data.receivedBytes);
          subscriber.complete();
        } else {
          subscriber.error(
            new HttpErrorResponse({ status: xhr.status, error: body, url: uploadUrl }),
          );
        }
      };
      xhr.onerror = () =>
        subscriber.error(new HttpErrorResponse({ status: 0, error: null, url: uploadUrl }));
      xhr.send(chunk);
      return () => {
        if (xhr.readyState !== XMLHttpRequest.DONE) xhr.abort();
      };
    });
  }

  private async data<T>(request: Observable<{ data: T }>): Promise<T> {
    return (await firstValueFrom(request)).data;
  }
}
