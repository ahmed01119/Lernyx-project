import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { AccessGrant, AccessTarget, AccessTargetOption, StudentAccess } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface GrantFields {
  identifier: string;
  target: AccessTarget;
  endsOn: string | null;
  note?: string;
}

/** Students' access given by the team (M2.1b). */
@Injectable({ providedIn: 'root' })
export class StudentsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/access`;

  async list(): Promise<StudentAccess[]> {
    return (await firstValueFrom(this.http.get<{ data: StudentAccess[] }>(this.base))).data;
  }

  /** Courses and books that can be given, with their access terms. */
  async targets(): Promise<AccessTargetOption[]> {
    const url = `${this.base}/targets`;
    return (await firstValueFrom(this.http.get<{ data: AccessTargetOption[] }>(url))).data;
  }

  async grant(fields: GrantFields): Promise<AccessGrant> {
    return (await firstValueFrom(this.http.post<{ data: AccessGrant }>(this.base, fields))).data;
  }

  async update(id: string, version: number, endsOn: string | null): Promise<AccessGrant> {
    const url = `${this.base}/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.put<{ data: AccessGrant }>(url, { version, endsOn })))
      .data;
  }

  async revoke(id: string, version: number): Promise<void> {
    const url = `${this.base}/${encodeURIComponent(id)}/revoke`;
    await firstValueFrom(this.http.post(url, { version }));
  }
}
