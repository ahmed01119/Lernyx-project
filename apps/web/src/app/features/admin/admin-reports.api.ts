import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  PlatformActivity,
  PlatformGrowth,
  PlatformRenewals,
  PlatformRevenue,
  PlatformTeachers,
  ReportLang,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';
import { downloadSheet } from '../reports/reports.api';

export interface PeriodFilter {
  from: string;
  to: string;
}

/** The Super Admin's platform reports (M4.5c). */
@Injectable({ providedIn: 'root' })
export class AdminReportsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/admin/reports`;

  growth(f: PeriodFilter): Promise<PlatformGrowth> {
    return this.get<PlatformGrowth>('growth', f);
  }

  activity(f: PeriodFilter): Promise<PlatformActivity> {
    return this.get<PlatformActivity>('activity', f);
  }

  teachers(f: PeriodFilter): Promise<PlatformTeachers> {
    return this.get<PlatformTeachers>('teachers', f);
  }

  revenue(f: PeriodFilter): Promise<PlatformRevenue> {
    return this.get<PlatformRevenue>('revenue', f);
  }

  /** Not tied to a period: what ends within 30 days, counted now. */
  async renewals(): Promise<PlatformRenewals> {
    return (
      await firstValueFrom(this.http.get<{ data: PlatformRenewals }>(`${this.base}/renewals`))
    ).data;
  }

  /** `teachers` or `payments`. */
  sheet(kind: 'teachers' | 'payments', f: PeriodFilter, lang: ReportLang): Promise<void> {
    const params = new HttpParams().set('from', f.from).set('to', f.to).set('lang', lang);
    return downloadSheet(
      this.http,
      `${this.base}/sheets/${kind}`,
      params,
      `${kind}-${f.from}-${f.to}.xlsx`,
    );
  }

  private async get<T>(path: string, f: PeriodFilter): Promise<T> {
    const params = new HttpParams().set('from', f.from).set('to', f.to);
    return (await firstValueFrom(this.http.get<{ data: T }>(`${this.base}/${path}`, { params })))
      .data;
  }
}
