import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  PublicPageInput,
  PublicPageSettings,
  PublicTeacherSetting,
  PublicTeachersInput,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** The teacher's public page settings (M1.4a). The workspace header comes from the interceptor. */
@Injectable({ providedIn: 'root' })
export class PublicPageApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/public-page`;

  async get(): Promise<PublicPageSettings> {
    return (await firstValueFrom(this.http.get<{ data: PublicPageSettings }>(this.base))).data;
  }

  async save(input: PublicPageInput): Promise<PublicPageSettings> {
    return (await firstValueFrom(this.http.put<{ data: PublicPageSettings }>(this.base, input)))
      .data;
  }

  /** The cropped picture; its type travels as the request's Content-Type. */
  async setPhoto(photo: Blob): Promise<PublicPageSettings> {
    return (
      await firstValueFrom(this.http.put<{ data: PublicPageSettings }>(`${this.base}/photo`, photo))
    ).data;
  }

  async removePhoto(): Promise<PublicPageSettings> {
    return (
      await firstValueFrom(this.http.delete<{ data: PublicPageSettings }>(`${this.base}/photo`))
    ).data;
  }

  /** A center's teachers on its page, in order (M5.4a). */
  async teachers(): Promise<PublicTeacherSetting[]> {
    const url = `${API}/workspace/teachers/on-page`;
    return (await firstValueFrom(this.http.get<{ data: PublicTeacherSetting[] }>(url))).data;
  }

  async saveTeachers(input: PublicTeachersInput): Promise<PublicTeacherSetting[]> {
    const url = `${API}/workspace/teachers/on-page`;
    return (await firstValueFrom(this.http.put<{ data: PublicTeacherSetting[] }>(url, input))).data;
  }
}
