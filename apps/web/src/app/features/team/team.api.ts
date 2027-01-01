import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  ActivityEntry,
  InvitationSummary,
  MemberSummary,
  PermissionCatalog,
  RoleSummary,
  StaffOverviewEntry,
  StaffSeats,
  WorkspaceSummary,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** Roles and extra permissions given to a member or an invitation. */
export interface AccessInput {
  roleIds: string[];
  extraPermissions: string[];
}

export interface RoleInput {
  name: string;
  description?: string;
  permissions: string[];
}

/** The workspace team (M4.1): members, invitations, roles and the supervisor's view (D66, D67). */
@Injectable({ providedIn: 'root' })
export class TeamApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace`;

  private async get<T>(url: string, params?: Record<string, string>): Promise<T> {
    return (await firstValueFrom(this.http.get<{ data: T }>(url, { params }))).data;
  }

  members(): Promise<MemberSummary[]> {
    return this.get(`${this.base}/members`);
  }

  seats(): Promise<StaffSeats> {
    return this.get(`${this.base}/members/seats`);
  }

  async updateMember(id: string, input: AccessInput): Promise<MemberSummary> {
    const url = `${this.base}/members/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.patch<{ data: MemberSummary }>(url, input))).data;
  }

  async removeMember(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.base}/members/${encodeURIComponent(id)}`));
  }

  roles(): Promise<RoleSummary[]> {
    return this.get(`${this.base}/roles`);
  }

  async createRole(input: RoleInput): Promise<RoleSummary> {
    const url = `${this.base}/roles`;
    return (await firstValueFrom(this.http.post<{ data: RoleSummary }>(url, input))).data;
  }

  async updateRole(id: string, input: RoleInput): Promise<RoleSummary> {
    const url = `${this.base}/roles/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.patch<{ data: RoleSummary }>(url, input))).data;
  }

  async deleteRole(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.base}/roles/${encodeURIComponent(id)}`));
  }

  /** The newest invitations first (the API keeps the last 100 in reach). */
  invitations(): Promise<InvitationSummary[]> {
    return this.get(`${this.base}/invitations`, { limit: '100' });
  }

  async invite(input: AccessInput & { email: string }): Promise<InvitationSummary> {
    const url = `${this.base}/invitations`;
    return (await firstValueFrom(this.http.post<{ data: InvitationSummary }>(url, input))).data;
  }

  async revokeInvitation(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.base}/invitations/${encodeURIComponent(id)}`));
  }

  catalog(): Promise<PermissionCatalog> {
    return this.get(`${API}/permissions`);
  }

  async activity(
    query: { memberId?: string; cursor?: string } = {},
  ): Promise<{ data: ActivityEntry[]; nextCursor: string | null }> {
    const params: Record<string, string> = { limit: '30' };
    if (query.memberId) params['memberId'] = query.memberId;
    if (query.cursor) params['cursor'] = query.cursor;
    return firstValueFrom(
      this.http.get<{ data: ActivityEntry[]; nextCursor: string | null }>(
        `${this.base}/staff/activity`,
        { params },
      ),
    );
  }

  overview(): Promise<StaffOverviewEntry[]> {
    return this.get(`${this.base}/staff/overview`);
  }
}

/** Invitations sent to the signed-in user's verified email, from any workspace. */
@Injectable({ providedIn: 'root' })
export class MyInvitationsApi {
  private readonly http = inject(HttpClient);

  async list(): Promise<InvitationSummary[]> {
    const url = `${API}/me/invitations`;
    return (await firstValueFrom(this.http.get<{ data: InvitationSummary[] }>(url))).data;
  }

  async accept(id: string): Promise<WorkspaceSummary> {
    const url = `${API}/me/invitations/${encodeURIComponent(id)}/accept`;
    return (await firstValueFrom(this.http.post<{ data: WorkspaceSummary }>(url, {}))).data;
  }

  async decline(id: string): Promise<void> {
    const url = `${API}/me/invitations/${encodeURIComponent(id)}/decline`;
    await firstValueFrom(this.http.post(url, {}));
  }
}
