import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { AttemptAnswer, AttemptResult, AttemptView, StudentExam } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { NATIVE_APP } from '../../core/native/native-app';

/** Taking a teacher's exams (M3.2), under the teacher's address. */
@Injectable({ providedIn: 'root' })
export class TakeApi {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  /** For calls that pass by the interceptors. */
  private readonly origin = inject(NATIVE_APP)?.apiOrigin ?? '';

  private base(slug: string): string {
    return `${API}/learn/t/${encodeURIComponent(slug)}`;
  }

  async exam(slug: string, examId: string): Promise<StudentExam> {
    const url = `${this.base(slug)}/exams/${encodeURIComponent(examId)}`;
    return (await firstValueFrom(this.http.get<{ data: StudentExam }>(url))).data;
  }

  /** Starts an attempt, or returns the one going on. */
  async start(slug: string, examId: string): Promise<AttemptView> {
    const url = `${this.base(slug)}/exams/${encodeURIComponent(examId)}/attempts`;
    return (await firstValueFrom(this.http.post<{ data: AttemptView }>(url, {}))).data;
  }

  async attempt(slug: string, attemptId: string): Promise<AttemptView> {
    const url = `${this.base(slug)}/attempts/${encodeURIComponent(attemptId)}`;
    return (await firstValueFrom(this.http.get<{ data: AttemptView }>(url))).data;
  }

  async save(slug: string, attemptId: string, answers: AttemptAnswer[]): Promise<void> {
    const url = `${this.base(slug)}/attempts/${encodeURIComponent(attemptId)}/answers`;
    await firstValueFrom(this.http.put(url, { answers }));
  }

  async submit(slug: string, attemptId: string): Promise<AttemptResult> {
    const url = `${this.base(slug)}/attempts/${encodeURIComponent(attemptId)}/submit`;
    return (await firstValueFrom(this.http.post<{ data: AttemptResult }>(url, {}))).data;
  }

  /** Shows the right answers (D90); the exam is then taken no more. */
  async requestAnswers(slug: string, attemptId: string): Promise<AttemptResult> {
    const url = `${this.base(slug)}/attempts/${encodeURIComponent(attemptId)}/answers-request`;
    return (await firstValueFrom(this.http.post<{ data: AttemptResult }>(url, {}))).data;
  }

  async result(slug: string, attemptId: string): Promise<AttemptResult> {
    const url = `${this.base(slug)}/attempts/${encodeURIComponent(attemptId)}/result`;
    return (await firstValueFrom(this.http.get<{ data: AttemptResult }>(url))).data;
  }

  /** The student left the tab: told to the teacher. Survives the page closing; no answer read. */
  away(slug: string, attemptId: string): void {
    const token = this.auth.accessToken();
    if (!token) return;
    void fetch(`${this.origin}${this.base(slug)}/attempts/${encodeURIComponent(attemptId)}/away`, {
      method: 'POST',
      keepalive: true,
      headers: { authorization: `Bearer ${token}` },
    }).catch(() => undefined);
  }
}
