import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  BookReading,
  ComingUpItem,
  ContinueItem,
  CourseAccess,
  FileLink,
  Heartbeat,
  HeartbeatResult,
  LearnLesson,
  LibraryItem,
  BookingInput,
  MyBookings,
  MyGroup,
  MyOffer,
  PlayTicket,
  TeacherDirectory,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API, toApiError } from '../../core/api/api-error';
import { AuthService } from '../../core/auth/auth.service';
import { NATIVE_APP } from '../../core/native/native-app';

/** Watching lessons (M1.5a), under the teacher's address. */
@Injectable({ providedIn: 'root' })
export class LearnApi {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  /** For calls that pass by the interceptors. */
  private readonly origin = inject(NATIVE_APP)?.apiOrigin ?? '';

  private base(slug: string): string {
    return `${API}/learn/t/${encodeURIComponent(slug)}`;
  }

  /** "Continue where you stopped", newest first (M1.5b). */
  async continueWatching(): Promise<ContinueItem[]> {
    const url = `${API}/learn/continue`;
    return (await firstValueFrom(this.http.get<{ data: ContinueItem[] }>(url))).data;
  }

  /** The student's groups in centers, soonest first (M5.5a). */
  async groups(): Promise<MyGroup[]> {
    const url = `${API}/learn/groups`;
    return (await firstValueFrom(this.http.get<{ data: MyGroup[] }>(url))).data;
  }

  /** The student's open booking requests, across centers (M5.5d). */
  async bookings(): Promise<MyBookings> {
    const url = `${API}/learn/bookings`;
    return (await firstValueFrom(this.http.get<{ data: MyBookings }>(url))).data;
  }

  async book(body: BookingInput): Promise<MyBookings> {
    const url = `${API}/learn/bookings`;
    return (await firstValueFrom(this.http.post<{ data: MyBookings }>(url, body))).data;
  }

  async cancelBooking(id: string): Promise<MyBookings> {
    const url = `${API}/learn/bookings/${id}/cancel`;
    return (await firstValueFrom(this.http.post<{ data: MyBookings }>(url, {}))).data;
  }

  /** Places offered to the student from waitlists, soonest ending first (M5.5b). */
  async groupOffers(): Promise<MyOffer[]> {
    const url = `${API}/learn/group-offers`;
    return (await firstValueFrom(this.http.get<{ data: MyOffer[] }>(url))).data;
  }

  async decideOffer(id: string, accept: boolean): Promise<void> {
    const url = `${API}/learn/group-offers/${id}/${accept ? 'accept' : 'decline'}`;
    await firstValueFrom(this.http.post(url, {}));
  }

  /** Teachers and centers on the platform, the student's own first (D102). */
  async teachers(query: {
    subject?: string;
    grade?: string;
    q?: string;
    cursor?: string;
  }): Promise<TeacherDirectory> {
    const params = Object.fromEntries(
      Object.entries(query).filter((e): e is [string, string] => e[1] !== undefined),
    );
    const url = `${API}/learn/teachers`;
    return (await firstValueFrom(this.http.get<{ data: TeacherDirectory }>(url, { params }))).data;
  }

  /** What needs the student in the next days, across teachers, soonest first (M4.5b-2). */
  async comingUp(): Promise<ComingUpItem[]> {
    const url = `${API}/learn/coming-up`;
    return (await firstValueFrom(this.http.get<{ data: ComingUpItem[] }>(url))).data;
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

  /** Opens a held book in the reader (M2.4b): its pages' sizes and where the student stopped. */
  async openBook(slug: string, bookId: string): Promise<BookReading> {
    const url = `${this.base(slug)}/books/${encodeURIComponent(bookId)}/read`;
    return (await firstValueFrom(this.http.get<{ data: BookReading }>(url))).data;
  }

  /** One page of a held book, as a PDF of its own. */
  async bookPage(slug: string, bookId: string, page: number, file: string): Promise<ArrayBuffer> {
    const url = `${this.base(slug)}/books/${encodeURIComponent(bookId)}/pages/${page}`;
    try {
      return await firstValueFrom(
        this.http.get(url, { params: { file }, responseType: 'arraybuffer' }),
      );
    } catch (error) {
      throw toApiError(readProblem(error));
    }
  }

  async saveBookPlace(slug: string, bookId: string, page: number): Promise<void> {
    const url = `${this.base(slug)}/books/${encodeURIComponent(bookId)}/position`;
    await firstValueFrom(this.http.put(url, { page }));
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
    void fetch(
      `${this.origin}${this.base(slug)}/sessions/${encodeURIComponent(sessionId)}/heartbeat`,
      {
        method: 'POST',
        keepalive: true,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      },
    ).catch(() => undefined);
  }

  async complete(slug: string, lessonId: string): Promise<HeartbeatResult> {
    const url = `${this.base(slug)}/lessons/${encodeURIComponent(lessonId)}/complete`;
    return (await firstValueFrom(this.http.post<{ data: HeartbeatResult }>(url, {}))).data;
  }
}

/** A refusal arrives as bytes too when bytes were asked for: turned back into the API's answer. */
function readProblem(error: unknown): unknown {
  if (!(error instanceof HttpErrorResponse) || !(error.error instanceof ArrayBuffer)) return error;
  try {
    return new HttpErrorResponse({
      status: error.status,
      error: JSON.parse(new TextDecoder().decode(error.error)) as unknown,
    });
  } catch {
    return error;
  }
}
