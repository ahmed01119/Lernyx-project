import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { ReferralBoard, ReferralProgram, StudentInvite } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** Referrals (M8.5). Every change by the team answers with the whole page. */
@Injectable({ providedIn: 'root' })
export class ReferralsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/referrals`;

  async board(): Promise<ReferralBoard> {
    return (await firstValueFrom(this.http.get<{ data: ReferralBoard }>(this.base))).data;
  }

  async save(program: ReferralProgram): Promise<ReferralBoard> {
    const url = `${this.base}/program`;
    return (await firstValueFrom(this.http.put<{ data: ReferralBoard }>(url, program))).data;
  }

  /** Stops the inviter's coupon while it is not used. */
  async stop(id: string): Promise<ReferralBoard> {
    const url = `${this.base}/${encodeURIComponent(id)}/stop`;
    return (await firstValueFrom(this.http.post<{ data: ReferralBoard }>(url, {}))).data;
  }

  /** The signed-in student's links and earned coupons. */
  async mine(): Promise<StudentInvite[]> {
    const url = `${API}/learn/invites`;
    return (await firstValueFrom(this.http.get<{ data: StudentInvite[] }>(url))).data;
  }
}
