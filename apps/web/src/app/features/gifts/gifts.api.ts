import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { TeamGift } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** Gifts paid by transfer (M8.4), the team's side; a payer sees theirs with their payments. */
@Injectable({ providedIn: 'root' })
export class GiftsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/gifts`;

  async list(state: 'open' | 'closed'): Promise<TeamGift[]> {
    const res = this.http.get<{ data: TeamGift[] }>(this.base, { params: { state } });
    return (await firstValueFrom(res)).data;
  }

  async stop({ id, version }: TeamGift): Promise<TeamGift> {
    const url = `${this.base}/${encodeURIComponent(id)}/stop`;
    return (await firstValueFrom(this.http.post<{ data: TeamGift }>(url, { version }))).data;
  }
}
