import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import type {
  AdminDashboard,
  AdminWorkspaceBilling,
  AdminWorkspaceDetail,
  AdminWorkspaceSummary,
  PlanSummary,
  recordSubscriptionSchema,
  WorkspaceStatus,
} from '@edu/shared';
import { firstValueFrom, type Observable } from 'rxjs';
import type { z } from 'zod';
import { AdminAccess } from '../../core/admin/admin-access';
import { API, toApiError } from '../../core/api/api-error';

export type WorkspaceDecision = 'approve' | 'reject' | 'suspend' | 'reactivate';

export type RecordPaymentInput = z.input<typeof recordSubscriptionSchema>;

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

  /** Newest first. `q` matches the name, the link or the owner's email. */
  workspaces(query: {
    status?: WorkspaceStatus;
    q?: string;
    cursor?: string;
    limit?: number;
  }): Promise<AdminWorkspacePage> {
    let params = new HttpParams();
    if (query.status) params = params.set('status', query.status);
    if (query.q) params = params.set('q', query.q);
    if (query.cursor) params = params.set('cursor', query.cursor);
    if (query.limit) params = params.set('limit', query.limit);
    return this.call(this.http.get<AdminWorkspacePage>(`${this.base}/workspaces`, { params }));
  }

  async workspace(id: string): Promise<AdminWorkspaceDetail> {
    return (
      await this.call(
        this.http.get<{ data: AdminWorkspaceDetail }>(`${this.base}/workspaces/${id}`),
      )
    ).data;
  }

  /** Approve, reject (reason), suspend (reason) or reactivate; the owner is emailed. */
  async decide(
    id: string,
    decision: WorkspaceDecision,
    reason?: string,
  ): Promise<AdminWorkspaceDetail> {
    return (
      await this.call(
        this.http.post<{ data: AdminWorkspaceDetail }>(
          `${this.base}/workspaces/${id}/${decision}`,
          reason ? { reason } : {},
        ),
      )
    ).data;
  }

  /** Subscription, usage against the plan's limits, every subscription and every payment. */
  async billing(id: string): Promise<AdminWorkspaceBilling> {
    return (
      await this.call(
        this.http.get<{ data: AdminWorkspaceBilling }>(`${this.base}/workspaces/${id}/billing`),
      )
    ).data;
  }

  /**
   * Records a teacher's transfer and the subscription it pays for (D28). An upgrade starts at
   * once; a renewal or a smaller plan starts when the paid time ends (D64).
   */
  async recordPayment(id: string, input: RecordPaymentInput): Promise<AdminWorkspaceBilling> {
    return (
      await this.call(
        this.http.post<{ data: AdminWorkspaceBilling }>(
          `${this.base}/workspaces/${id}/subscriptions`,
          input,
        ),
      )
    ).data;
  }

  /** Every plan, the trial and retired ones included. */
  async plans(): Promise<PlanSummary[]> {
    return (await this.call(this.http.get<{ data: PlanSummary[] }>(`${this.base}/plans`))).data;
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
