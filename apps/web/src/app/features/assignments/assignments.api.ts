import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AssignmentDetail,
  AssignmentType,
  FileLink,
  HandInItem,
  HandInPage,
  StudentAssignment,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface AssignmentSettingsFields {
  type: AssignmentType;
  title: string;
  instructions: string;
  maxScore: number;
  dueAt: string | null;
  acceptLate: boolean;
}

export interface HandInFilter {
  assignmentId: string | null;
  state: 'pending' | 'marked';
  page: number;
}

/** The teacher's assignments and hand-ins (M3.5a). The workspace header is added by the interceptor. */
@Injectable({ providedIn: 'root' })
export class AssignmentsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/assignments`;
  private readonly handIns = `${API}/workspace/hand-ins`;

  async get(id: string): Promise<AssignmentDetail> {
    const url = `${this.base}/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.get<{ data: AssignmentDetail }>(url))).data;
  }

  async save(
    id: string,
    version: number,
    fields: AssignmentSettingsFields,
  ): Promise<AssignmentDetail> {
    const url = `${this.base}/${encodeURIComponent(id)}`;
    const body = { ...fields, version };
    return (await firstValueFrom(this.http.patch<{ data: AssignmentDetail }>(url, body))).data;
  }

  async queue(filter: HandInFilter): Promise<HandInPage> {
    const params: Record<string, string> = { state: filter.state, page: String(filter.page) };
    if (filter.assignmentId) params['assignmentId'] = filter.assignmentId;
    return (await firstValueFrom(this.http.get<{ data: HandInPage }>(this.handIns, { params })))
      .data;
  }

  async mark(item: HandInItem, score: number, note: string): Promise<HandInItem> {
    const url = `${this.handIns}/${encodeURIComponent(item.id)}`;
    const body = { score, note, version: item.version };
    return (await firstValueFrom(this.http.put<{ data: HandInItem }>(url, body))).data;
  }

  async fileUrl(fileId: string): Promise<string> {
    const url = `${this.handIns}/files/${encodeURIComponent(fileId)}`;
    return (await firstValueFrom(this.http.get<{ data: FileLink }>(url))).data.url;
  }
}

/** A student's assignments (M3.5a), under the teacher's address. */
@Injectable({ providedIn: 'root' })
export class HandInApi {
  private readonly http = inject(HttpClient);

  private base(slug: string, id: string): string {
    return `${API}/learn/t/${encodeURIComponent(slug)}/assignments/${encodeURIComponent(id)}`;
  }

  async get(slug: string, id: string): Promise<StudentAssignment> {
    return (await firstValueFrom(this.http.get<{ data: StudentAssignment }>(this.base(slug, id))))
      .data;
  }

  /** Sends the files; sending again replaces the earlier ones. */
  async send(slug: string, id: string, files: File[]): Promise<StudentAssignment> {
    const form = new FormData();
    for (const file of files) form.append('files', file, file.name);
    const url = `${this.base(slug, id)}/hand-in`;
    return (await firstValueFrom(this.http.post<{ data: StudentAssignment }>(url, form))).data;
  }

  async fileUrl(slug: string, id: string, fileId: string): Promise<string> {
    const url = `${this.base(slug, id)}/files/${encodeURIComponent(fileId)}`;
    return (await firstValueFrom(this.http.get<{ data: FileLink }>(url))).data.url;
  }
}
