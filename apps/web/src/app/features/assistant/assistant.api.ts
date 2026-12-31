import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { AssistantState, LessonOutline, LessonText, StudentAssistantState } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** The student's assistant (M10.4a), the team's side: its switches and the lesson texts. */
@Injectable({ providedIn: 'root' })
export class AssistantApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace`;

  async state(): Promise<AssistantState> {
    const url = `${this.base}/assistant`;
    return (await firstValueFrom(this.http.get<{ data: AssistantState }>(url))).data;
  }

  /** The owner only. */
  async turn(enabled: boolean): Promise<void> {
    await firstValueFrom(this.http.put(`${this.base}/assistant`, { enabled }));
  }

  async ofStudent(studentId: string): Promise<StudentAssistantState> {
    const url = this.studentUrl(studentId);
    return (await firstValueFrom(this.http.get<{ data: StudentAssistantState }>(url))).data;
  }

  /** The owner only. */
  async stop(studentId: string, stopped: boolean): Promise<void> {
    await firstValueFrom(this.http.put(this.studentUrl(studentId), { stopped }));
  }

  async lessonText(lessonId: string): Promise<LessonText> {
    const url = this.lessonUrl(lessonId);
    return (await firstValueFrom(this.http.get<{ data: LessonText }>(url))).data;
  }

  async saveLessonText(lessonId: string, version: number, body: string): Promise<LessonOutline> {
    const url = this.lessonUrl(lessonId);
    return (await firstValueFrom(this.http.put<{ data: LessonOutline }>(url, { version, body })))
      .data;
  }

  private studentUrl(studentId: string): string {
    return `${this.base}/students/${encodeURIComponent(studentId)}/assistant`;
  }

  private lessonUrl(lessonId: string): string {
    return `${this.base}/lessons/${encodeURIComponent(lessonId)}/assistant-text`;
  }
}
