import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { RedeemResult } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** A student using a prepaid code (M2.2b). */
@Injectable({ providedIn: 'root' })
export class RedeemApi {
  private readonly http = inject(HttpClient);

  async redeem(code: string): Promise<RedeemResult> {
    const url = `${API}/access-codes/redeem`;
    return (await firstValueFrom(this.http.post<{ data: RedeemResult }>(url, { code }))).data;
  }
}
