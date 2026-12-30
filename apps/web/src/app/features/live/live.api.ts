import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  GroupLiveDetail,
  LiveAttendance,
  LiveDetail,
  LiveRecordingTicket,
  LiveTicket,
  StudentGroupLive,
  StudentLive,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface LiveSettingsFields {
  title: string;
  description: string;
  startsAt: string | null;
  durationMinutes: number;
  record: boolean;
}

/** The teacher's live classes (M7.1). The workspace header is added by the interceptor. */
@Injectable({ providedIn: 'root' })
export class LiveApi {
  private readonly http = inject(HttpClient);

  private url(id: string): string {
    return `${API}/workspace/live/${encodeURIComponent(id)}`;
  }

  async get(id: string): Promise<LiveDetail> {
    return (await firstValueFrom(this.http.get<{ data: LiveDetail }>(this.url(id)))).data;
  }

  async save(id: string, version: number, fields: LiveSettingsFields): Promise<LiveDetail> {
    const body = { ...fields, version };
    return (await firstValueFrom(this.http.patch<{ data: LiveDetail }>(this.url(id), body))).data;
  }

  async start(id: string): Promise<LiveDetail> {
    const url = `${this.url(id)}/start`;
    return (await firstValueFrom(this.http.post<{ data: LiveDetail }>(url, {}))).data;
  }

  async end(id: string): Promise<LiveDetail> {
    const url = `${this.url(id)}/end`;
    return (await firstValueFrom(this.http.post<{ data: LiveDetail }>(url, {}))).data;
  }

  async join(id: string): Promise<LiveTicket> {
    const url = `${this.url(id)}/join`;
    return (await firstValueFrom(this.http.post<{ data: LiveTicket }>(url, {}))).data;
  }

  async attendance(id: string): Promise<LiveAttendance> {
    const url = `${this.url(id)}/attendance`;
    return (await firstValueFrom(this.http.get<{ data: LiveAttendance }>(url))).data;
  }

  async startRecording(id: string): Promise<LiveRecordingTicket> {
    const url = `${this.url(id)}/recordings`;
    return (await firstValueFrom(this.http.post<{ data: LiveRecordingTicket }>(url, {}))).data;
  }

  async finishRecording(id: string, recordingId: string, sizeBytes: number): Promise<LiveDetail> {
    const url = `${this.url(id)}/recordings/${encodeURIComponent(recordingId)}/finish`;
    return (await firstValueFrom(this.http.post<{ data: LiveDetail }>(url, { sizeBytes }))).data;
  }

  async setSpeaker(id: string, studentId: string, allowed: boolean): Promise<void> {
    const url = `${this.url(id)}/students/${encodeURIComponent(studentId)}/mic`;
    await firstValueFrom(this.http.put(url, { allowed }));
  }
}

/** A student's live classes (M7.1), under the teacher's address. */
@Injectable({ providedIn: 'root' })
export class StudentLiveApi {
  private readonly http = inject(HttpClient);

  private url(slug: string, id: string): string {
    return `${API}/learn/t/${encodeURIComponent(slug)}/live/${encodeURIComponent(id)}`;
  }

  async get(slug: string, id: string): Promise<StudentLive> {
    return (await firstValueFrom(this.http.get<{ data: StudentLive }>(this.url(slug, id)))).data;
  }

  async join(slug: string, id: string): Promise<LiveTicket> {
    const url = `${this.url(slug, id)}/join`;
    return (await firstValueFrom(this.http.post<{ data: LiveTicket }>(url, {}))).data;
  }

  async setHand(slug: string, id: string, up: boolean): Promise<void> {
    await firstValueFrom(this.http.put(`${this.url(slug, id)}/hand`, { up }));
  }
}

/** A center group's sessions given online (M7.4). */
@Injectable({ providedIn: 'root' })
export class GroupLiveApi {
  private readonly http = inject(HttpClient);

  private url(id: string): string {
    return `${API}/workspace/group-sessions/${encodeURIComponent(id)}`;
  }

  async get(id: string): Promise<GroupLiveDetail> {
    return (await firstValueFrom(this.http.get<{ data: GroupLiveDetail }>(this.url(id)))).data;
  }

  async start(id: string): Promise<GroupLiveDetail> {
    const url = `${this.url(id)}/start`;
    return (await firstValueFrom(this.http.post<{ data: GroupLiveDetail }>(url, {}))).data;
  }

  async end(id: string): Promise<GroupLiveDetail> {
    const url = `${this.url(id)}/end`;
    return (await firstValueFrom(this.http.post<{ data: GroupLiveDetail }>(url, {}))).data;
  }

  async join(id: string): Promise<LiveTicket> {
    const url = `${this.url(id)}/join`;
    return (await firstValueFrom(this.http.post<{ data: LiveTicket }>(url, {}))).data;
  }

  async attendance(id: string): Promise<LiveAttendance> {
    const url = `${this.url(id)}/attendance`;
    return (await firstValueFrom(this.http.get<{ data: LiveAttendance }>(url))).data;
  }

  async setSpeaker(id: string, studentId: string, allowed: boolean): Promise<void> {
    const url = `${this.url(id)}/students/${encodeURIComponent(studentId)}/mic`;
    await firstValueFrom(this.http.put(url, { allowed }));
  }
}

/** The online room of a student's group (M7.4), under the center's address. */
@Injectable({ providedIn: 'root' })
export class StudentGroupLiveApi {
  private readonly http = inject(HttpClient);

  private url(slug: string, groupId: string): string {
    return `${API}/learn/t/${encodeURIComponent(slug)}/groups/${encodeURIComponent(groupId)}/live`;
  }

  async get(slug: string, groupId: string): Promise<StudentGroupLive> {
    const url = this.url(slug, groupId);
    return (await firstValueFrom(this.http.get<{ data: StudentGroupLive }>(url))).data;
  }

  async join(slug: string, groupId: string, sessionId: string): Promise<LiveTicket> {
    const url = `${this.url(slug, groupId)}/${encodeURIComponent(sessionId)}/join`;
    return (await firstValueFrom(this.http.post<{ data: LiveTicket }>(url, {}))).data;
  }

  async setHand(slug: string, groupId: string, sessionId: string, up: boolean): Promise<void> {
    const url = `${this.url(slug, groupId)}/${encodeURIComponent(sessionId)}/hand`;
    await firstValueFrom(this.http.put(url, { up }));
  }
}
