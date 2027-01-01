import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { GradingItem, GradingPage } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface GradingFilter {
  examId: string | null;
  state: 'pending' | 'marked';
  page: number;
}

/** Marking written answers (M3.3a). The active workspace header is added by the interceptor. */
@Injectable({ providedIn: 'root' })
export class GradingApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/grading`;

  async queue(filter: GradingFilter): Promise<GradingPage> {
    const params: Record<string, string> = { state: filter.state, page: String(filter.page) };
    if (filter.examId) params['examId'] = filter.examId;
    return (await firstValueFrom(this.http.get<{ data: GradingPage }>(this.base, { params }))).data;
  }

  async grade(answerId: string, earned: number, note: string): Promise<GradingItem> {
    const url = `${this.base}/answers/${encodeURIComponent(answerId)}`;
    return (await firstValueFrom(this.http.put<{ data: GradingItem }>(url, { earned, note }))).data;
  }
}
