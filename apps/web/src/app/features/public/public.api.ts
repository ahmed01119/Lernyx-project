import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  CenterPlaces,
  ExplorePage,
  PublicBook,
  PublicBundle,
  PublicCenter,
  PublicCourse,
  PublicTeacher,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** Public teacher and course pages (M1.4b). No session needed; rendered on the server too. */
@Injectable({ providedIn: 'root' })
export class PublicApi {
  private readonly http = inject(HttpClient);
  /** The last page asked for: the address guard and the page share one request. */
  private last: { slug: string; at: number; page: Promise<PublicTeacher> } | null = null;

  async teacher(slug: string): Promise<PublicTeacher> {
    if (this.last?.slug === slug && Date.now() - this.last.at < 5000) return this.last.page;
    const url = `${API}/public/teachers/${encodeURIComponent(slug)}`;
    const page = firstValueFrom(this.http.get<{ data: PublicTeacher }>(url)).then((r) => r.data);
    this.last = { slug, at: Date.now(), page };
    page.catch(() => (this.last = null));
    return page;
  }

  /** Courses, books and teachers across the platform (M9.3). */
  async explore(query: Record<string, string | undefined>): Promise<ExplorePage> {
    const params = Object.fromEntries(
      Object.entries(query).filter((e): e is [string, string] => !!e[1]),
    );
    const url = `${API}/public/explore`;
    return (await firstValueFrom(this.http.get<{ data: ExplorePage }>(url, { params }))).data;
  }

  /** A center's page (M5.4a). */
  async center(slug: string): Promise<PublicCenter> {
    const url = `${API}/public/centers/${encodeURIComponent(slug)}`;
    return (await firstValueFrom(this.http.get<{ data: PublicCenter }>(url))).data;
  }

  /** How full the center's listed groups are, as badges (M5.5d); never cached. */
  async places(slug: string): Promise<CenterPlaces> {
    const url = `${API}/public/centers/${encodeURIComponent(slug)}/places`;
    return (await firstValueFrom(this.http.get<{ data: CenterPlaces }>(url))).data;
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

  /** A bundle's page (M8.2). */
  async bundle(slug: string, bundleId: string): Promise<PublicBundle> {
    const url = `${API}/public/teachers/${encodeURIComponent(slug)}/bundles/${encodeURIComponent(bundleId)}`;
    return (await firstValueFrom(this.http.get<{ data: PublicBundle }>(url))).data;
  }
}

/** The free sample's address: the server sends it on to a signed file (M1.6b). */
export const bookSampleUrl = (slug: string, bookId: string): string =>
  `${API}/public/teachers/${encodeURIComponent(slug)}/books/${encodeURIComponent(bookId)}/sample`;

/** A teacher's or a center's page address (M5.4a). */
export const pageLink = (who: { kind: 'TEACHER' | 'CENTER'; slug: string }): string[] => [
  who.kind === 'CENTER' ? '/c' : '/t',
  who.slug,
];
