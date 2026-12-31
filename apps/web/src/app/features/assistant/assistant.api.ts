import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AssistantReport,
  AssistantState,
  AssistantTab,
  LessonAssistant,
  LessonOutline,
  LessonText,
  StudentAssistantState,
  TeamConversation,
  TeamConversationPage,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** The assistant (M10.4), the team's side: its switches, the lesson texts, what students asked. */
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

  /** Students' conversations with it, latest first. */
  async conversations(tab: AssistantTab, page: number): Promise<TeamConversationPage> {
    const url = `${this.base}/assistant/conversations`;
    const params = { tab, page: String(page) };
    return (await firstValueFrom(this.http.get<{ data: TeamConversationPage }>(url, { params })))
      .data;
  }

  async conversation(id: string): Promise<TeamConversation> {
    const url = `${this.base}/assistant/conversations/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.get<{ data: TeamConversation }>(url))).data;
  }

  private studentUrl(studentId: string): string {
    return `${this.base}/students/${encodeURIComponent(studentId)}/assistant`;
  }

  private lessonUrl(lessonId: string): string {
    return `${this.base}/lessons/${encodeURIComponent(lessonId)}/assistant-text`;
  }
}

/** The assistant on a lesson (M10.4b), the student's side. */
@Injectable({ providedIn: 'root' })
export class LessonAssistantApi {
  private readonly http = inject(HttpClient);

  async read(slug: string, lessonId: string): Promise<LessonAssistant> {
    const url = this.url(slug, lessonId);
    return (await firstValueFrom(this.http.get<{ data: LessonAssistant }>(url))).data;
  }

  /** Answers after some seconds, with the conversation as it then stands. */
  async ask(
    slug: string,
    lessonId: string,
    conversationId: string | null,
    body: string,
  ): Promise<LessonAssistant> {
    const url = `${this.url(slug, lessonId)}/questions`;
    const sent = { conversationId, body };
    return (await firstValueFrom(this.http.post<{ data: LessonAssistant }>(url, sent))).data;
  }

  async report(
    slug: string,
    lessonId: string,
    questionId: string,
    report: AssistantReport,
  ): Promise<void> {
    const url = `${this.url(slug, lessonId)}/questions/${encodeURIComponent(questionId)}/report`;
    await firstValueFrom(this.http.post(url, { report }));
  }

  /** Passes the question to the team; answers with its help request. */
  async pass(slug: string, lessonId: string, questionId: string): Promise<string> {
    const url = `${this.url(slug, lessonId)}/questions/${encodeURIComponent(questionId)}/pass`;
    return (await firstValueFrom(this.http.post<{ data: { ticketId: string } }>(url, {}))).data
      .ticketId;
  }

  private url(slug: string, lessonId: string): string {
    const lesson = encodeURIComponent(lessonId);
    return `${API}/learn/t/${encodeURIComponent(slug)}/lessons/${lesson}/assistant`;
  }
}
