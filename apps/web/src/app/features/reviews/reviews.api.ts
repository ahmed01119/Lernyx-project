import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import type {
  AdminReview,
  MyRating,
  PublicReviewPage,
  ReviewReportReason,
  SaveReview,
  TeamReview,
  TeamReviewSummary,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

/** Course ratings (M2.4c): the student's own, the teacher's team, and the Super Admin. */
@Injectable({ providedIn: 'root' })
export class ReviewsApi {
  private readonly http = inject(HttpClient);
  private readonly team = `${API}/workspace/reviews`;
  private readonly admin = `${API}/admin/reviews`;

  /** Reports waiting for the Super Admin, for the menu's count. */
  readonly openReports = signal(0);

  async mine(slug: string, courseId: string): Promise<MyRating> {
    return (await firstValueFrom(this.http.get<{ data: MyRating }>(own(slug, courseId)))).data;
  }

  async save(slug: string, courseId: string, input: SaveReview): Promise<MyRating> {
    return (await firstValueFrom(this.http.put<{ data: MyRating }>(own(slug, courseId), input)))
      .data;
  }

  async remove(slug: string, courseId: string): Promise<void> {
    await firstValueFrom(this.http.delete(own(slug, courseId)));
  }

  /** More written ratings of a course, for anyone. */
  async more(slug: string, courseId: string, cursor: string): Promise<PublicReviewPage> {
    const url = `${API}/public/teachers/${encodeURIComponent(slug)}/courses/${encodeURIComponent(courseId)}/reviews`;
    return firstValueFrom(this.http.get<PublicReviewPage>(url, { params: { cursor } }));
  }

  async list(filter: {
    courseId?: string;
    stars?: number;
    cursor?: string;
  }): Promise<Page<TeamReview>> {
    return firstValueFrom(this.http.get<Page<TeamReview>>(this.team, { params: query(filter) }));
  }

  async summary(): Promise<TeamReviewSummary> {
    const url = `${this.team}/summary`;
    return (await firstValueFrom(this.http.get<{ data: TeamReviewSummary }>(url))).data;
  }

  async reply(review: TeamReview, reply: string): Promise<TeamReview> {
    const url = `${this.team}/${encodeURIComponent(review.id)}/reply`;
    const body = { version: review.version, reply };
    return (await firstValueFrom(this.http.put<{ data: TeamReview }>(url, body))).data;
  }

  async report(review: TeamReview, reason: ReviewReportReason, note: string): Promise<TeamReview> {
    const url = `${this.team}/${encodeURIComponent(review.id)}/report`;
    const body = { version: review.version, reason, note };
    return (await firstValueFrom(this.http.post<{ data: TeamReview }>(url, body))).data;
  }

  async reported(state: 'open' | 'answered', cursor?: string): Promise<Page<AdminReview>> {
    const params = query({ state, cursor });
    return firstValueFrom(this.http.get<Page<AdminReview>>(this.admin, { params }));
  }

  async decide(review: AdminReview, hide: boolean, reason: string): Promise<AdminReview> {
    const url = `${this.admin}/${encodeURIComponent(review.id)}/decide`;
    const body = { version: review.version, hide, reason };
    const answer = await firstValueFrom(this.http.post<{ data: AdminReview }>(url, body));
    void this.refreshReports();
    return answer.data;
  }

  /** Reads the count again. Only a hint in the menu, so a failure changes nothing. */
  async refreshReports(): Promise<void> {
    try {
      const url = `${this.admin}/summary`;
      const answer = await firstValueFrom(this.http.get<{ data: { open: number } }>(url));
      this.openReports.set(answer.data.open);
    } catch {
      // The page itself reports what does not work.
    }
  }
}

const own = (slug: string, courseId: string) =>
  `${API}/learn/t/${encodeURIComponent(slug)}/courses/${encodeURIComponent(courseId)}/review`;

function query(values: Record<string, string | number | undefined>): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) params = params.set(key, value);
  }
  return params;
}
