import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { MarksReport, ReportLang, SalesReport, StudentsReport } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API, toApiError } from '../../core/api/api-error';

export interface ReportFilter {
  from: string;
  to: string;
  courseId?: string;
}

/** The teacher's reports and their Excel sheets (M4.5a). */
@Injectable({ providedIn: 'root' })
export class ReportsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/reports`;

  async courses(): Promise<{ id: string; title: string }[]> {
    const url = `${this.base}/courses`;
    return (await firstValueFrom(this.http.get<{ data: { id: string; title: string }[] }>(url)))
      .data;
  }

  students(f: ReportFilter): Promise<StudentsReport> {
    return this.get<StudentsReport>('students', f);
  }

  marks(f: ReportFilter): Promise<MarksReport> {
    return this.get<MarksReport>('marks', f);
  }

  sales(f: ReportFilter): Promise<SalesReport> {
    return this.get<SalesReport>('sales', f);
  }

  /**
   * Downloads a sheet and saves it under `name`. A refusal comes back as a file too; it is read
   * and thrown as the usual error so the page can show it.
   */
  async sheet(
    kind: 'students' | 'marks' | 'sales',
    query: Partial<ReportFilter> & { lang: ReportLang },
    name: string,
  ): Promise<void> {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(query)) if (v) params = params.set(k, v);
    await downloadSheet(this.http, `${this.base}/sheets/${kind}`, params, name);
  }

  private async get<T>(path: string, f: ReportFilter): Promise<T> {
    let params = new HttpParams().set('from', f.from).set('to', f.to);
    if (f.courseId) params = params.set('courseId', f.courseId);
    return (await firstValueFrom(this.http.get<{ data: T }>(`${this.base}/${path}`, { params })))
      .data;
  }
}

/**
 * Downloads an Excel sheet and saves it under `name` (M4.5a, M4.5c). A refusal comes back as a
 * file too; it is read and thrown as the usual error so the page can show it.
 */
export async function downloadSheet(
  http: HttpClient,
  url: string,
  params: HttpParams,
  name: string,
): Promise<void> {
  try {
    const blob = await firstValueFrom(http.get(url, { params, responseType: 'blob' }));
    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  } catch (err) {
    if (err instanceof HttpErrorResponse && err.error instanceof Blob) {
      let body: unknown = null;
      try {
        body = JSON.parse(await err.error.text());
      } catch {
        // Not JSON: keep the original error.
      }
      throw toApiError(
        new HttpErrorResponse({
          error: body,
          status: err.status,
          statusText: err.statusText,
          url: err.url ?? undefined,
        }),
      );
    }
    throw err;
  }
}
