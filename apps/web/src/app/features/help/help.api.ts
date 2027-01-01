import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import type {
  CreateFaq,
  Faq,
  FaqAi,
  FaqPage,
  FaqPlace,
  FaqRequests,
  StudentFaq,
  UpdateFaq,
  FileLink,
  HelpQueuePage,
  HelpRequestDetail,
  HelpRequestSummary,
  HelpQueueTab,
  HelpTeamMember,
  HelpUpdates,
  ReplyDraft,
  ReplyDraftsState,
  SavedReply,
  SavedReplyInput,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** What a new request is about (M4.3). */
export type HelpTarget =
  | { kind: 'LESSON'; lessonId: string }
  | { kind: 'EXAM'; attemptId: string }
  | { kind: 'QUESTION'; attemptId: string; questionId: string };

function form(fields: Record<string, string>, picture: File | null): FormData {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.set(key, value);
  if (picture) body.set('picture', picture, picture.name || 'picture');
  return body;
}

/** A student's help requests with every teacher (M4.3). */
@Injectable({ providedIn: 'root' })
export class MyHelpApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/me/help`;

  async ask(
    slug: string,
    target: HelpTarget,
    body: string,
    picture: File | null,
  ): Promise<HelpRequestDetail> {
    const url = `${API}/learn/t/${encodeURIComponent(slug)}/help`;
    const fields: Record<string, string> = { ...target, body };
    return (
      await firstValueFrom(this.http.post<{ data: HelpRequestDetail }>(url, form(fields, picture)))
    ).data;
  }

  async mine(): Promise<HelpRequestSummary[]> {
    return (await firstValueFrom(this.http.get<{ data: HelpRequestSummary[] }>(this.base))).data;
  }

  async detail(id: string): Promise<HelpRequestDetail> {
    const url = `${this.base}/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.get<{ data: HelpRequestDetail }>(url))).data;
  }

  /** What changed since the reader's copy, asked while the conversation is open. */
  async updates(id: string, after: number, events: number): Promise<HelpUpdates> {
    const url = `${this.base}/${encodeURIComponent(id)}/updates`;
    const params = { after: String(after), events: String(events) };
    return (await firstValueFrom(this.http.get<{ data: HelpUpdates }>(url, { params }))).data;
  }

  async reply(id: string, body: string, picture: File | null): Promise<HelpRequestDetail> {
    const url = `${this.base}/${encodeURIComponent(id)}/replies`;
    return (
      await firstValueFrom(
        this.http.post<{ data: HelpRequestDetail }>(url, form({ body }, picture)),
      )
    ).data;
  }

  async close(id: string): Promise<HelpRequestDetail> {
    const url = `${this.base}/${encodeURIComponent(id)}/close`;
    return (await firstValueFrom(this.http.post<{ data: HelpRequestDetail }>(url, {}))).data;
  }

  async pictureUrl(id: string, messageId: string): Promise<string> {
    const url = `${this.base}/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}/picture`;
    return (await firstValueFrom(this.http.get<{ data: FileLink }>(url))).data.url;
  }
}

/** The team's help requests (M4.3). */
@Injectable({ providedIn: 'root' })
export class HelpDeskApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/help`;

  /** Requests waiting for the team, for the menu badge; null until asked. */
  readonly waiting = signal<number | null>(null);

  async queue(status: HelpQueueTab, page: number, courseId?: string): Promise<HelpQueuePage> {
    const params: Record<string, string> = { status, page: String(page) };
    if (courseId) params['courseId'] = courseId;
    const result = await firstValueFrom(this.http.get<HelpQueuePage>(this.base, { params }));
    this.waiting.set(result.waiting);
    return result;
  }

  async refreshWaiting(): Promise<void> {
    try {
      const res = await firstValueFrom(
        this.http.get<{ data: { waiting: number } }>(`${this.base}/summary`),
      );
      this.waiting.set(res.data.waiting);
    } catch {
      // A badge is not worth an error; the next page move asks again.
    }
  }

  async courses(): Promise<{ id: string; title: string }[]> {
    const url = `${this.base}/courses`;
    return (await firstValueFrom(this.http.get<{ data: { id: string; title: string }[] }>(url)))
      .data;
  }

  async detail(id: string): Promise<HelpRequestDetail> {
    const url = `${this.base}/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.get<{ data: HelpRequestDetail }>(url))).data;
  }

  /** What changed since the reader's copy, asked while the conversation is open. */
  async updates(id: string, after: number, events: number): Promise<HelpUpdates> {
    const url = `${this.base}/${encodeURIComponent(id)}/updates`;
    const params = { after: String(after), events: String(events) };
    return (await firstValueFrom(this.http.get<{ data: HelpUpdates }>(url, { params }))).data;
  }

  async close(id: string): Promise<HelpRequestDetail> {
    const url = `${this.base}/${encodeURIComponent(id)}/close`;
    const detail = (await firstValueFrom(this.http.post<{ data: HelpRequestDetail }>(url, {})))
      .data;
    void this.refreshWaiting();
    return detail;
  }

  async pictureUrl(id: string, messageId: string): Promise<string> {
    const url = `${this.base}/${encodeURIComponent(id)}/messages/${encodeURIComponent(messageId)}/picture`;
    return (await firstValueFrom(this.http.get<{ data: FileLink }>(url))).data.url;
  }

  /** Members a request can be given to, the teacher first (M4.3b). */
  async members(): Promise<HelpTeamMember[]> {
    const url = `${this.base}/members`;
    return (await firstValueFrom(this.http.get<{ data: HelpTeamMember[] }>(url))).data;
  }

  async claim(id: string): Promise<HelpRequestDetail> {
    return this.act(id, 'claim', {});
  }

  /** Gives the request to a member, or takes it back with `null`. */
  async assign(id: string, userId: string | null): Promise<HelpRequestDetail> {
    return this.act(id, 'assign', { userId });
  }

  async escalate(id: string, note: string): Promise<HelpRequestDetail> {
    return this.act(id, 'escalate', note ? { note } : {});
  }

  /** `fromDraft`: the reply began as a draft written with AI (M10.3b). */
  async answer(
    id: string,
    body: string,
    picture: File | null,
    fromDraft: boolean,
  ): Promise<HelpRequestDetail> {
    const url = `${this.base}/${encodeURIComponent(id)}/replies`;
    const fields = { body, fromDraft: String(fromDraft) };
    const detail = (
      await firstValueFrom(this.http.post<{ data: HelpRequestDetail }>(url, form(fields, picture)))
    ).data;
    void this.refreshWaiting();
    return detail;
  }

  /** A note for the team only. */
  async note(id: string, body: string): Promise<HelpRequestDetail> {
    return this.act(id, 'notes', { body });
  }

  /** The student's other requests with this teacher (M4.3b-2). */
  async others(id: string): Promise<HelpRequestSummary[]> {
    const url = `${this.base}/${encodeURIComponent(id)}/others`;
    return (await firstValueFrom(this.http.get<{ data: HelpRequestSummary[] }>(url))).data;
  }

  private async act(id: string, action: string, body: object): Promise<HelpRequestDetail> {
    const url = `${this.base}/${encodeURIComponent(id)}/${action}`;
    return (await firstValueFrom(this.http.post<{ data: HelpRequestDetail }>(url, body))).data;
  }
}

/** The team's saved replies (M4.3b-2). */
@Injectable({ providedIn: 'root' })
export class SavedRepliesApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/saved-replies`;

  async list(): Promise<SavedReply[]> {
    return (await firstValueFrom(this.http.get<{ data: SavedReply[] }>(this.base))).data;
  }

  async create(input: SavedReplyInput): Promise<SavedReply> {
    return (await firstValueFrom(this.http.post<{ data: SavedReply }>(this.base, input))).data;
  }

  async update(id: string, input: SavedReplyInput): Promise<SavedReply> {
    const url = `${this.base}/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.patch<{ data: SavedReply }>(url, input))).data;
  }

  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.base}/${encodeURIComponent(id)}`));
  }
}

/** Answers drafted with AI (M10.3b). */
@Injectable({ providedIn: 'root' })
export class ReplyDraftsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/reply-drafts`;

  async state(): Promise<ReplyDraftsState> {
    return (await firstValueFrom(this.http.get<{ data: ReplyDraftsState }>(this.base))).data;
  }

  async turn(enabled: boolean): Promise<void> {
    await firstValueFrom(this.http.put(`${this.base}/switch`, { enabled }));
  }

  /** Takes as long as the AI does, up to a minute and a half. */
  async write(requestId: string): Promise<ReplyDraft> {
    const url = `${this.base}/${encodeURIComponent(requestId)}`;
    return (await firstValueFrom(this.http.post<{ data: ReplyDraft }>(url, {}))).data;
  }
}

/** Common questions (M10.1): the team's, and a student's where they stand. */
@Injectable({ providedIn: 'root' })
export class FaqsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/faqs`;

  async list(status: 'DRAFT' | 'PUBLISHED', page: number, courseId?: string): Promise<FaqPage> {
    const params: Record<string, string> = { status, page: String(page) };
    if (courseId) params['courseId'] = courseId;
    return firstValueFrom(this.http.get<FaqPage>(this.base, { params }));
  }

  async courses(): Promise<{ id: string; title: string }[]> {
    const url = `${this.base}/courses`;
    return (await firstValueFrom(this.http.get<{ data: { id: string; title: string }[] }>(url)))
      .data;
  }

  /** The lessons and exams of a course a question may be put on. */
  async places(courseId: string): Promise<FaqPlace[]> {
    const url = `${this.base}/places/${encodeURIComponent(courseId)}`;
    return (await firstValueFrom(this.http.get<{ data: FaqPlace[] }>(url))).data;
  }

  async create(input: CreateFaq): Promise<Faq> {
    return (await firstValueFrom(this.http.post<{ data: Faq }>(this.base, input))).data;
  }

  async update(id: string, input: UpdateFaq): Promise<Faq> {
    const url = `${this.base}/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.patch<{ data: Faq }>(url, input))).data;
  }

  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${this.base}/${encodeURIComponent(id)}`));
  }

  /** The help requests a draft came from. */
  async requests(id: string): Promise<FaqRequests> {
    const url = `${this.base}/${encodeURIComponent(id)}/requests`;
    return (await firstValueFrom(this.http.get<{ data: FaqRequests }>(url))).data;
  }

  async ai(): Promise<FaqAi> {
    return (await firstValueFrom(this.http.get<{ data: FaqAi }>(`${this.base}/ai`))).data;
  }

  async setAi(enabled: boolean): Promise<FaqAi> {
    return (await firstValueFrom(this.http.put<{ data: FaqAi }>(`${this.base}/ai`, { enabled })))
      .data;
  }

  /** Published ones for a student: on a course, a lesson, or beside a result. */
  async mine(slug: string, where: FaqWhere): Promise<StudentFaq[]> {
    const url = `${API}/learn/t/${encodeURIComponent(slug)}/faqs`;
    return (
      await firstValueFrom(this.http.get<{ data: StudentFaq[] }>(url, { params: { ...where } }))
    ).data;
  }
}

export type FaqWhere = { courseId: string } | { lessonId: string } | { attemptId: string };
