import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { BookDetail, BookSummary, UploadTicket } from '@edu/shared';
import { firstValueFrom, type Observable } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface BookFields {
  title: string;
  gradeLevelId: string;
  subjectId: string;
  description: string;
}

export interface BookChange extends Partial<BookFields> {
  samplePages?: number;
  alsoPrinted?: boolean;
  courseIds?: string[];
}

/** A new edition (M9.2); `giveToHolders`: those who hold the book read it too. */
export interface NewEdition {
  label: string;
  changes: string;
  giveToHolders: boolean;
}

/** The teacher's books (M1.6a). */
@Injectable({ providedIn: 'root' })
export class BooksApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/books`;

  list(): Promise<BookSummary[]> {
    return this.data(this.http.get<{ data: BookSummary[] }>(this.base));
  }

  get(id: string): Promise<BookDetail> {
    return this.data(this.http.get<{ data: BookDetail }>(`${this.base}/${id}`));
  }

  create(fields: BookFields): Promise<BookDetail> {
    return this.data(this.http.post<{ data: BookDetail }>(this.base, fields));
  }

  update(id: string, version: number, change: BookChange): Promise<BookDetail> {
    return this.data(
      this.http.put<{ data: BookDetail }>(`${this.base}/${id}`, { version, ...change }),
    );
  }

  status(
    id: string,
    action: 'publish' | 'unpublish' | 'archive',
    version: number,
  ): Promise<BookDetail> {
    return this.data(
      this.http.post<{ data: BookDetail }>(`${this.base}/${id}/${action}`, { version }),
    );
  }

  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.base}/${id}`));
  }

  startFile(id: string, file: File): Promise<UploadTicket> {
    return this.data(
      this.http.post<{ data: UploadTicket }>(`${this.base}/${id}/file`, {
        kind: 'DOCUMENT',
        fileName: file.name,
        sizeBytes: file.size,
      }),
    );
  }

  /** The file is up: it replaces the current edition's, or starts the edition given. */
  completeFile(id: string, mediaId: string, edition?: NewEdition): Promise<BookDetail> {
    return this.data(
      this.http.post<{ data: BookDetail }>(`${this.base}/${id}/file/${mediaId}/complete`, {
        edition,
      }),
    );
  }

  giveEdition(id: string, version: number): Promise<BookDetail> {
    return this.data(
      this.http.post<{ data: BookDetail }>(`${this.base}/${id}/editions/give`, { version }),
    );
  }

  editionUrl(id: string, number: number): Promise<{ url: string }> {
    return this.data(
      this.http.get<{ data: { url: string } }>(`${this.base}/${id}/editions/${number}/file-url`),
    );
  }

  fileUrl(id: string, part: 'file' | 'sample'): Promise<{ url: string }> {
    return this.data(
      this.http.get<{ data: { url: string } }>(`${this.base}/${id}/file-url`, {
        params: { part },
      }),
    );
  }

  setCover(id: string, cover: Blob): Promise<BookDetail> {
    return this.data(this.http.put<{ data: BookDetail }>(`${this.base}/${id}/cover`, cover));
  }

  clearCover(id: string): Promise<BookDetail> {
    return this.data(this.http.delete<{ data: BookDetail }>(`${this.base}/${id}/cover`));
  }

  private async data<T>(request: Observable<{ data: T }>): Promise<T> {
    return (await firstValueFrom(request)).data;
  }
}
