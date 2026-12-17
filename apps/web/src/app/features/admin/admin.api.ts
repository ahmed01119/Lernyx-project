import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import type { AdminDashboard, AdminWorkspaceSummary, WorkspaceStatus } from '@edu/shared';
import { firstValueFrom, type Observable } from 'rxjs';
import { AdminAccess } from '../../core/admin/admin-access';
import { API, toApiError } from '../../core/api/api-error';

export interface AdminWorkspacePage {
  data: AdminWorkspaceSummary[];
  nextCursor: string | null;
}

/** Calls of the Super Admin API (`/api/v1/admin`, section 10.7). */
@Injectable({ providedIn: 'root' })
export class AdminApi {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly access = inject(AdminAccess);
  private readonly base = `${API}/admin`;

  async dashboard(): Promise<AdminDashboard> {
    return (await this.call(this.http.get<{ data: AdminDashboard }>(`${this.base}/dashboard`)))
      .data;
  }

  workspaces(query: { status?: WorkspaceStatus; limit?: number }): Promise<AdminWorkspacePage> {
    let params = new HttpParams();
    if (query.status) params = params.set('status', query.status);
    if (query.limit) params = params.set('limit', query.limit);
    return this.call(this.http.get<AdminWorkspacePage>(`${this.base}/workspaces`, { params }));
  }

  /** When the device's code check lapses (12 hours), asks for the code again, then comes back. */
  private async call<T>(request: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(request);
    } catch (error) {
      if (toApiError(error).code === 'ADMIN_MFA_REQUIRED') {
        this.access.lapsed();
        void this.router.navigate(['/admin/verify'], { queryParams: { next: this.router.url } });
      }
      throw error;
    }
  }
}
