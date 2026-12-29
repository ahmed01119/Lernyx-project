import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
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

export type ComplaintSide = 'sender' | 'team';

const BASE: Record<ComplaintSide, string> = {
  sender: `${API}/me/complaints`,
  team: `${API}/workspace/complaints`,
};

const data = async <T>(call: Observable<{ data: T }>): Promise<T> =>
  (await firstValueFrom(call)).data;

function form(fields: Record<string, string | undefined>, picture: File | null): FormData {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) if (value) body.set(key, value);
  if (picture) body.set('picture', picture, picture.name || 'picture');
  return body;
}

/** Complaints (M6.4), for whoever sent them and for the team that received them. */
@Injectable({ providedIn: 'root' })
export class ComplaintsApi {
  private readonly http = inject(HttpClient);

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

  queue(status: HelpStatus, page: number): Promise<ComplaintQueuePage> {
    return firstValueFrom(
      this.http.get<ComplaintQueuePage>(BASE.team, { params: { status, page } }),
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
