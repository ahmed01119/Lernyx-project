import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { WorkspaceDashboard } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** The team's console home (M4.5b-1): figures by permission and the work waiting. */
@Injectable({ providedIn: 'root' })
export class DashboardApi {
  private readonly http = inject(HttpClient);

  async get(): Promise<WorkspaceDashboard> {
    const url = `${API}/workspace/dashboard`;
    return (await firstValueFrom(this.http.get<{ data: WorkspaceDashboard }>(url))).data;
  }
}
