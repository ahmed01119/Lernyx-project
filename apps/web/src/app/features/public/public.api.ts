import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { PublicCourse, PublicTeacher } from '@edu/shared';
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
}
