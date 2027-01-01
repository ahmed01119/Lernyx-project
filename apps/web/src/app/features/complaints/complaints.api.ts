import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import type {
  ComplaintDetail,
  ComplaintPlace,
  ComplaintQueuePage,
  ComplaintSummary,
  FileLink,
  HelpStatus,
  MakeComplaint,
} from '@edu/shared';
import { firstValueFrom, type Observable } from 'rxjs';
import { API } from '../../core/api/api-error';

export type ComplaintSide = 'sender' | 'team' | 'platform';

const BASE: Record<ComplaintSide, string> = {
  sender: `${API}/me/complaints`,
  team: `${API}/workspace/complaints`,
  platform: `${API}/admin/complaints`,
};

const data = async <T>(call: Observable<{ data: T }>): Promise<T> =>
  (await firstValueFrom(call)).data;

function form(fields: Record<string, string | undefined>, picture: File | null): FormData {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) if (value) body.set(key, value);
  if (picture) body.set('picture', picture, picture.name || 'picture');
  return body;
}

/** Complaints (M6.4): for whoever sent them, the team that received them, and Lernova. */
@Injectable({ providedIn: 'root' })
export class ComplaintsApi {
  private readonly http = inject(HttpClient);

  /** Complaints waiting for Lernova, for the admin menu (M6.4b). */
  readonly waiting = signal(0);

  async refreshWaiting(): Promise<void> {
    try {
      const url = `${BASE.platform}/summary`;
      this.waiting.set((await data(this.http.get<{ data: { waiting: number } }>(url))).waiting);
    } catch {
      // The page itself reports what does not work.
    }
  }

  places(): Promise<ComplaintPlace[]> {
    return data(this.http.get<{ data: ComplaintPlace[] }>(`${BASE.sender}/places`));
  }

  mine(): Promise<ComplaintSummary[]> {
    return data(this.http.get<{ data: ComplaintSummary[] }>(BASE.sender));
  }

  make(input: MakeComplaint, picture: File | null): Promise<ComplaintDetail> {
    return data(
      this.http.post<{ data: ComplaintDetail }>(BASE.sender, form({ ...input }, picture)),
    );
  }

  queue(side: 'team' | 'platform', status: HelpStatus, page: number): Promise<ComplaintQueuePage> {
    return firstValueFrom(
      this.http.get<ComplaintQueuePage>(BASE[side], { params: { status, page } }),
    );
  }

  detail(side: ComplaintSide, id: string): Promise<ComplaintDetail> {
    return data(this.http.get<{ data: ComplaintDetail }>(this.one(side, id)));
  }

  reply(
    side: ComplaintSide,
    id: string,
    body: string,
    picture: File | null,
  ): Promise<ComplaintDetail> {
    const url = `${this.one(side, id)}/replies`;
    return data(this.http.post<{ data: ComplaintDetail }>(url, form({ body }, picture)));
  }

  escalate(id: string, body: string, picture: File | null): Promise<ComplaintDetail> {
    const url = `${this.one('sender', id)}/escalate`;
    return data(this.http.post<{ data: ComplaintDetail }>(url, form({ body }, picture)));
  }

  close(side: ComplaintSide, id: string): Promise<ComplaintDetail> {
    return data(this.http.post<{ data: ComplaintDetail }>(`${this.one(side, id)}/close`, {}));
  }

  async pictureUrl(side: ComplaintSide, id: string, messageId: string): Promise<string> {
    const url = `${this.one(side, id)}/messages/${encodeURIComponent(messageId)}/picture`;
    return (await data(this.http.get<{ data: FileLink }>(url))).url;
  }

  private one(side: ComplaintSide, id: string): string {
    return `${BASE[side]}/${encodeURIComponent(id)}`;
  }
}
