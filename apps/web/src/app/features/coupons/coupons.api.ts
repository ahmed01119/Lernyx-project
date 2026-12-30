import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { AccessTarget, AccessTargetOption, Coupon, CouponDiscount } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface CouponLimits {
  maxUses: number | null;
  expiresOn: string | null;
}

export interface NewCoupon extends CouponLimits {
  code: string;
  discount: CouponDiscount;
  target: AccessTarget | null;
  oncePerStudent: boolean;
}

/** The team's coupons (M8.1). Every change answers with the whole list. */
@Injectable({ providedIn: 'root' })
export class CouponsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/coupons`;

  async list(): Promise<Coupon[]> {
    return (await firstValueFrom(this.http.get<{ data: Coupon[] }>(this.base))).data;
  }

  async targets(): Promise<AccessTargetOption[]> {
    const url = `${this.base}/targets`;
    return (await firstValueFrom(this.http.get<{ data: AccessTargetOption[] }>(url))).data;
  }

  async create(fields: NewCoupon): Promise<Coupon[]> {
    return (await firstValueFrom(this.http.post<{ data: Coupon[] }>(this.base, fields))).data;
  }

  async save(coupon: Coupon, change: Partial<CouponLimits & { active: boolean }>) {
    const { maxUses, expiresOn, active, version } = coupon;
    const url = `${this.base}/${encodeURIComponent(coupon.id)}`;
    const body = { maxUses, expiresOn, active, version, ...change };
    return (await firstValueFrom(this.http.put<{ data: Coupon[] }>(url, body))).data;
  }
}
