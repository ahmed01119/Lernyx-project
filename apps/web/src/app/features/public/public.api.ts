import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { PublicBook, PublicCourse, PublicTeacher } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** Public teacher and course pages (M1.4b). No session needed; rendered on the server too. */
@Injectable({ providedIn: 'root' })
export class PublicApi {
  private readonly http = inject(HttpClient);

  async teacher(slug: string): Promise<PublicTeacher> {
    const url = `${API}/public/teachers/${encodeURIComponent(slug)}`;
    return (await firstValueFrom(this.http.get<{ data: PublicTeacher }>(url))).data;
  }

  async course(slug: string, courseId: string): Promise<PublicCourse> {
    const url = `${API}/public/teachers/${encodeURIComponent(slug)}/courses/${encodeURIComponent(courseId)}`;
    return (await firstValueFrom(this.http.get<{ data: PublicCourse }>(url))).data;
  }

  /** A published book's page (M1.6b). */
  async book(slug: string, bookId: string): Promise<PublicBook> {
    const url = `${API}/public/teachers/${encodeURIComponent(slug)}/books/${encodeURIComponent(bookId)}`;
    return (await firstValueFrom(this.http.get<{ data: PublicBook }>(url))).data;
  }
}

/** The free sample's address: the server sends it on to a signed file (M1.6b). */
export const bookSampleUrl = (slug: string, bookId: string): string =>
  `${API}/public/teachers/${encodeURIComponent(slug)}/books/${encodeURIComponent(bookId)}/sample`;
