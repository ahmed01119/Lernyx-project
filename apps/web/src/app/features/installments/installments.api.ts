import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { StudentInstallmentPlan, TeamInstallmentPlan } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** Prices being paid in parts (M8.3): the team's side, and a student's own. */
@Injectable({ providedIn: 'root' })
export class InstallmentsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/installments`;

  async list(state: 'active' | 'closed'): Promise<TeamInstallmentPlan[]> {
    const params = { state };
    const res = this.http.get<{ data: TeamInstallmentPlan[] }>(this.base, { params });
    return (await firstValueFrom(res)).data;
  }

  async postpone(
    { id, version }: TeamInstallmentPlan,
    dueOn: string,
  ): Promise<TeamInstallmentPlan> {
    const url = `${this.base}/${encodeURIComponent(id)}/postpone`;
    const res = this.http.post<{ data: TeamInstallmentPlan }>(url, { dueOn, version });
    return (await firstValueFrom(res)).data;
  }

  async cancel({ id, version }: TeamInstallmentPlan): Promise<TeamInstallmentPlan> {
    const url = `${this.base}/${encodeURIComponent(id)}/cancel`;
    const res = this.http.post<{ data: TeamInstallmentPlan }>(url, { version });
    return (await firstValueFrom(res)).data;
  }

  /** The student's plans with every teacher. */
  async mine(): Promise<StudentInstallmentPlan[]> {
    const url = `${API}/learn/installments`;
    return (await firstValueFrom(this.http.get<{ data: StudentInstallmentPlan[] }>(url))).data;
  }
}
