import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import type {
  academicYearSchema,
  AdminAccount,
  AdminAuditEntry,
  AdminDashboard,
  AdminWorkspaceBilling,
  AdminWorkspaceDetail,
  AdminWorkspaceSummary,
  createPlanSchema,
  planVersionSchema,
  PlanSummary,
  recordSubscriptionSchema,
  TaxonomyKind,
  taxonomyItemCreateSchema,
  taxonomyItemUpdateSchema,
  TaxonomyTree,
  updatePlanSchema,
  WorkspaceStatus,
} from '@edu/shared';
import { firstValueFrom, type Observable } from 'rxjs';
import type { z } from 'zod';
import { AdminAccess } from '../../core/admin/admin-access';
import { API, toApiError } from '../../core/api/api-error';

export type WorkspaceDecision = 'approve' | 'reject' | 'suspend' | 'reactivate';

export type RecordPaymentInput = z.input<typeof recordSubscriptionSchema>;
export type CreatePlanInput = z.input<typeof createPlanSchema>;
export type PlanTermsInput = z.input<typeof planVersionSchema>;
export type PlanDetailsInput = z.input<typeof updatePlanSchema>;
export type TaxonomyCreateInput = z.input<typeof taxonomyItemCreateSchema>;
export type TaxonomyUpdateInput = z.input<typeof taxonomyItemUpdateSchema>;
export type AcademicYearInput = z.input<typeof academicYearSchema>;

export interface AuditPage {
  data: AdminAuditEntry[];
  nextCursor: string | null;
}

export interface AuditFilter {
  workspaceId?: string;
  actorUserId?: string;
  /** Action prefix, e.g. `workspace.`. */
  action?: string;
  cursor?: string;
  limit?: number;
}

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
    type?: 'TEACHER' | 'CENTER';
    q?: string;
    cursor?: string;
    limit?: number;
  }): Promise<AdminWorkspacePage> {
    let params = new HttpParams();
    if (query.status) params = params.set('status', query.status);
    if (query.type) params = params.set('type', query.type);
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

  async createPlan(input: CreatePlanInput): Promise<PlanSummary> {
    return (await this.call(this.http.post<{ data: PlanSummary }>(`${this.base}/plans`, input)))
      .data;
  }

  /** Names, order, and whether new teachers can buy it. */
  async updatePlan(id: string, input: PlanDetailsInput): Promise<PlanSummary> {
    return (
      await this.call(this.http.patch<{ data: PlanSummary }>(`${this.base}/plans/${id}`, input))
    ).data;
  }

  /** New limits and prices for future subscriptions; running ones keep theirs (W7). */
  async newPlanVersion(id: string, input: PlanTermsInput): Promise<PlanSummary> {
    return (
      await this.call(
        this.http.put<{ data: PlanSummary }>(`${this.base}/plans/${id}/version`, input),
      )
    ).data;
  }

  /** The account with this email or mobile number, and its devices (D20). */
  async findAccount(identifier: string): Promise<AdminAccount> {
    return (
      await this.call(
        this.http.post<{ data: AdminAccount }>(`${this.base}/accounts/find`, { identifier }),
      )
    ).data;
  }

  /** Signs the device out and takes it off the account. */
  async removeDevice(accountId: string, deviceId: string): Promise<void> {
    await this.call(
      this.http.delete<void>(`${this.base}/accounts/${accountId}/devices/${deviceId}`),
    );
  }

  /** Every audited action on the platform, newest first. */
  auditLogs(filter: AuditFilter): Promise<AuditPage> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(filter) as [string, string | number | undefined][]) {
      if (value !== undefined && value !== '') params = params.set(key, value);
    }
    return this.call(this.http.get<AuditPage>(`${this.base}/audit-logs`, { params }));
  }

  /** The whole taxonomy, hidden items included. */
  async taxonomy(): Promise<TaxonomyTree> {
    return (await this.call(this.http.get<{ data: TaxonomyTree }>(`${this.base}/taxonomy`))).data;
  }

  /** A system, a stage (parentId: system), a grade (parentId: stage) or a subject. */
  async createTaxonomyItem(kind: TaxonomyKind, input: TaxonomyCreateInput): Promise<string> {
    return (
      await this.call(
        this.http.post<{ data: { id: string } }>(`${this.base}/taxonomy/${kind}`, input),
      )
    ).data.id;
  }

  /** Names, order, or hidden; items are never deleted (R7). */
  async updateTaxonomyItem(
    kind: TaxonomyKind,
    id: string,
    input: TaxonomyUpdateInput,
  ): Promise<void> {
    await this.call(this.http.patch<void>(`${this.base}/taxonomy/${kind}/${id}`, input));
  }

  /** The subjects taught in a grade, replacing the previous list. */
  async setGradeSubjects(gradeId: string, subjectIds: string[]): Promise<void> {
    await this.call(
      this.http.put<void>(`${this.base}/taxonomy/grades/${gradeId}/subjects`, { subjectIds }),
    );
  }

  async createAcademicYear(input: AcademicYearInput): Promise<void> {
    await this.call(this.http.post<void>(`${this.base}/taxonomy/academic-years`, input));
  }

  async setCurrentAcademicYear(id: string): Promise<void> {
    await this.call(this.http.post<void>(`${this.base}/taxonomy/academic-years/${id}/current`, {}));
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
