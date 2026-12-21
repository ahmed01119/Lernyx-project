import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  ContinueItem,
  CourseAccess,
  FileLink,
  Heartbeat,
  HeartbeatResult,
  LearnLesson,
  LibraryItem,
  PlayTicket,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';

/** Watching lessons (M1.5a), under the teacher's address. */
@Injectable({ providedIn: 'root' })
export class LearnApi {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  private base(slug: string): string {
    return `${API}/learn/t/${encodeURIComponent(slug)}`;
  }

  /** "Continue where you stopped", newest first (M1.5b). */
  async continueWatching(): Promise<ContinueItem[]> {
    const url = `${API}/learn/continue`;
    return (await firstValueFrom(this.http.get<{ data: ContinueItem[] }>(url))).data;
  }

  /** Every course and book the student holds or held, with every teacher (M2.4a). */
  async library(): Promise<LibraryItem[]> {
    const url = `${API}/learn/library`;
    return (await firstValueFrom(this.http.get<{ data: LibraryItem[] }>(url))).data;
  }

  /** What the student holds for a course (M2.1b); null when nothing. */
  async courseAccess(slug: string, courseId: string): Promise<CourseAccess | null> {
    const url = `${this.base(slug)}/courses/${encodeURIComponent(courseId)}/access`;
    return (await firstValueFrom(this.http.get<{ data: CourseAccess | null }>(url))).data;
  }

  /** The same for a book (M2.2b). */
  async bookAccess(slug: string, bookId: string): Promise<CourseAccess | null> {
    const url = `${this.base(slug)}/books/${encodeURIComponent(bookId)}/access`;
    return (await firstValueFrom(this.http.get<{ data: CourseAccess | null }>(url))).data;
  }

  async lesson(slug: string, lessonId: string): Promise<LearnLesson> {
    const url = `${this.base(slug)}/lessons/${encodeURIComponent(lessonId)}`;
    return (await firstValueFrom(this.http.get<{ data: LearnLesson }>(url))).data;
  }

  async play(slug: string, mediaId: string): Promise<PlayTicket> {
    const url = `${this.base(slug)}/media/${encodeURIComponent(mediaId)}/play`;
    return (await firstValueFrom(this.http.post<{ data: PlayTicket }>(url, {}))).data;
  }

  async documentUrl(slug: string, mediaId: string): Promise<FileLink> {
    const url = `${this.base(slug)}/media/${encodeURIComponent(mediaId)}/url`;
    return (await firstValueFrom(this.http.get<{ data: FileLink }>(url))).data;
  }

  async heartbeat(slug: string, sessionId: string, body: Heartbeat): Promise<HeartbeatResult> {
    const url = `${this.base(slug)}/sessions/${encodeURIComponent(sessionId)}/heartbeat`;
    return (await firstValueFrom(this.http.post<{ data: HeartbeatResult }>(url, body))).data;
  }

  /** The last report when the page goes away: survives the page closing; no answer is read. */
  heartbeatOnLeave(slug: string, sessionId: string, body: Heartbeat): void {
    const token = this.auth.accessToken();
    if (!token) return;
    void fetch(`${this.base(slug)}/sessions/${encodeURIComponent(sessionId)}/heartbeat`, {
      method: 'POST',
      keepalive: true,
      credentials: 'include',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }).catch(() => undefined);
  }

  async complete(slug: string, lessonId: string): Promise<HeartbeatResult> {
    const url = `${this.base(slug)}/lessons/${encodeURIComponent(lessonId)}/complete`;
    return (await firstValueFrom(this.http.post<{ data: HeartbeatResult }>(url, {}))).data;
  }
}
