import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { ChildPage, ChildWeek, FamilyPerson, MyParents, ParentCode } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** Parents and children (M6.1): the student's side and the parent's. */
@Injectable({ providedIn: 'root' })
export class FamilyApi {
  private readonly http = inject(HttpClient);

  async parents(): Promise<MyParents> {
    return (await firstValueFrom(this.http.get<{ data: MyParents }>(`${API}/family/parents`))).data;
  }

  async makeCode(): Promise<ParentCode> {
    const url = `${API}/family/parents/code`;
    return (await firstValueFrom(this.http.post<{ data: ParentCode }>(url, {}))).data;
  }

  async removeParent(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${API}/family/parents/${encodeURIComponent(id)}`));
  }

  async children(): Promise<FamilyPerson[]> {
    const url = `${API}/family/children`;
    return (await firstValueFrom(this.http.get<{ data: FamilyPerson[] }>(url))).data;
  }

  async addChild(code: string): Promise<FamilyPerson> {
    const url = `${API}/family/children`;
    return (await firstValueFrom(this.http.post<{ data: FamilyPerson }>(url, { code }))).data;
  }

  async child(id: string): Promise<ChildPage> {
    const url = `${API}/family/children/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.get<{ data: ChildPage }>(url))).data;
  }

  async week(id: string, from: string): Promise<ChildWeek> {
    const url = `${API}/family/children/${encodeURIComponent(id)}/weeks/${encodeURIComponent(from)}`;
    return (await firstValueFrom(this.http.get<{ data: ChildWeek }>(url))).data;
  }

  async removeChild(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${API}/family/children/${encodeURIComponent(id)}`));
  }
}
