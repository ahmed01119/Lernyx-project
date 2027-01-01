import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  DeviceSummary,
  ExtraAttempt,
  Locale,
  ExtraAttemptInput,
  HelpRequestSummary,
  StudentNote,
  StudentPage,
  StudentPerformance,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** The student's page, the team's private notes and extra attempts (M4.4b). */
@Injectable({ providedIn: 'root' })
export class StudentPageApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/students`;

  page(studentId: string): Promise<StudentPage> {
    return this.get<StudentPage>(this.at(studentId));
  }

  notes(studentId: string): Promise<StudentNote[]> {
    return this.get<StudentNote[]>(`${this.at(studentId)}/notes`);
  }

  async addNote(studentId: string, body: string): Promise<StudentNote> {
    const url = `${this.at(studentId)}/notes`;
    return (await firstValueFrom(this.http.post<{ data: StudentNote }>(url, { body }))).data;
  }

  async editNote(studentId: string, noteId: string, body: string): Promise<StudentNote> {
    const url = `${this.at(studentId)}/notes/${encodeURIComponent(noteId)}`;
    return (await firstValueFrom(this.http.patch<{ data: StudentNote }>(url, { body }))).data;
  }

  async pinNote(studentId: string, noteId: string, pinned: boolean): Promise<StudentNote> {
    const url = `${this.at(studentId)}/notes/${encodeURIComponent(noteId)}/pin`;
    return (await firstValueFrom(this.http.put<{ data: StudentNote }>(url, { pinned }))).data;
  }

  async deleteNote(studentId: string, noteId: string): Promise<void> {
    const url = `${this.at(studentId)}/notes/${encodeURIComponent(noteId)}`;
    await firstValueFrom(this.http.delete(url));
  }

  devices(studentId: string): Promise<DeviceSummary[]> {
    return this.get<DeviceSummary[]>(`${this.at(studentId)}/devices`);
  }

  async removeDevice(studentId: string, deviceId: string): Promise<void> {
    const url = `${this.at(studentId)}/devices/${encodeURIComponent(deviceId)}`;
    await firstValueFrom(this.http.delete(url));
  }

  extraAttempts(studentId: string): Promise<ExtraAttempt[]> {
    return this.get<ExtraAttempt[]>(`${this.at(studentId)}/extra-attempts`);
  }

  async grantAttempts(examId: string, input: ExtraAttemptInput): Promise<ExtraAttempt> {
    const url = `${API}/workspace/exams/${encodeURIComponent(examId)}/extra-attempts`;
    return (await firstValueFrom(this.http.post<{ data: ExtraAttempt }>(url, input))).data;
  }

  /** The student's help requests with this teacher. */
  help(studentId: string): Promise<HelpRequestSummary[]> {
    return this.get<HelpRequestSummary[]>(
      `${API}/workspace/help/students/${encodeURIComponent(studentId)}`,
    );
  }

  performance(studentId: string, courseId: string): Promise<StudentPerformance> {
    return this.get<StudentPerformance>(this.performanceAt(studentId, courseId));
  }

  /** Has AI write the summary (M10.2): takes up to a minute and a half. */
  async writeSummary(
    studentId: string,
    courseId: string,
    locale: Locale,
  ): Promise<StudentPerformance> {
    const url = `${this.performanceAt(studentId, courseId)}/summary`;
    return (await firstValueFrom(this.http.post<{ data: StudentPerformance }>(url, { locale })))
      .data;
  }

  /** The owner's switch for summaries with AI. */
  async turnSummaries(enabled: boolean): Promise<void> {
    await firstValueFrom(this.http.put(`${API}/workspace/student-summaries`, { enabled }));
  }

  private performanceAt(studentId: string, courseId: string): string {
    return `${this.at(studentId)}/courses/${encodeURIComponent(courseId)}/performance`;
  }

  private at(studentId: string): string {
    return `${this.base}/${encodeURIComponent(studentId)}`;
  }

  private async get<T>(url: string): Promise<T> {
    return (await firstValueFrom(this.http.get<{ data: T }>(url))).data;
  }
}
