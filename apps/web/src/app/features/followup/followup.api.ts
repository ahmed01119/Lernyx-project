import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AlertRuleSetting,
  ContactMethod,
  ContactOutcome,
  FollowupDetail,
  FollowupPage,
  FollowupTab,
  StudentAlertRule,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface FollowupFilter {
  tab: FollowupTab;
  rule?: StudentAlertRule;
  courseId?: string;
  page: number;
}

/** The team's follow-up list and the teacher's alert rules (M4.4a). */
@Injectable({ providedIn: 'root' })
export class FollowupApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/followup`;

  list(filter: FollowupFilter): Promise<FollowupPage> {
    let params = new HttpParams().set('tab', filter.tab).set('page', filter.page);
    if (filter.rule) params = params.set('rule', filter.rule);
    if (filter.courseId) params = params.set('courseId', filter.courseId);
    return firstValueFrom(this.http.get<FollowupPage>(this.base, { params }));
  }

  async courses(): Promise<{ id: string; title: string }[]> {
    const url = `${this.base}/courses`;
    return (await firstValueFrom(this.http.get<{ data: { id: string; title: string }[] }>(url)))
      .data;
  }

  async detail(studentId: string): Promise<FollowupDetail> {
    return (await firstValueFrom(this.http.get<{ data: FollowupDetail }>(this.at(studentId)))).data;
  }

  take(studentId: string): Promise<FollowupDetail> {
    return this.post(`${this.at(studentId)}/take`, {});
  }

  release(studentId: string): Promise<FollowupDetail> {
    return this.post(`${this.at(studentId)}/release`, {});
  }

  contact(
    studentId: string,
    body: {
      method: ContactMethod;
      outcome: ContactOutcome;
      note: string | null;
      nextAt: string | null;
    },
  ): Promise<FollowupDetail> {
    return this.post(`${this.at(studentId)}/contacts`, body);
  }

  close(
    studentId: string,
    body: { alertIds: string[]; as: 'RESOLVED' | 'DISMISSED'; reason: string | null },
  ): Promise<FollowupDetail> {
    return this.post(`${this.at(studentId)}/alerts/close`, body);
  }

  async rules(): Promise<AlertRuleSetting[]> {
    const url = `${API}/workspace/alert-rules`;
    return (await firstValueFrom(this.http.get<{ data: AlertRuleSetting[] }>(url))).data;
  }

  async saveRules(rules: AlertRuleSetting[]): Promise<AlertRuleSetting[]> {
    const url = `${API}/workspace/alert-rules`;
    return (await firstValueFrom(this.http.put<{ data: AlertRuleSetting[] }>(url, { rules }))).data;
  }

  private at(studentId: string): string {
    return `${this.base}/${encodeURIComponent(studentId)}`;
  }

  private async post(url: string, body: unknown): Promise<FollowupDetail> {
    return (await firstValueFrom(this.http.post<{ data: FollowupDetail }>(url, body))).data;
  }
}
