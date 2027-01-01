import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { AccessTerms, InstallmentTerms, Pricing } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** What a price belongs to: a course or a book (M2.1). */
export interface PriceOwner {
  kind: 'courses' | 'books';
  id: string;
}

export interface PriceFields {
  pricePiasters: number;
  access: AccessTerms;
  installments: InstallmentTerms | null;
  giftable: boolean;
  version?: number;
}

/** Prices and access terms of courses and books (M2.1). */
@Injectable({ providedIn: 'root' })
export class PricingApi {
  private readonly http = inject(HttpClient);

  async get(owner: PriceOwner): Promise<Pricing | null> {
    return (await firstValueFrom(this.http.get<{ data: Pricing | null }>(this.url(owner)))).data;
  }

  async set(owner: PriceOwner, fields: PriceFields): Promise<Pricing> {
    return (await firstValueFrom(this.http.put<{ data: Pricing }>(this.url(owner), fields))).data;
  }

  async remove(owner: PriceOwner, version: number): Promise<Pricing> {
    const url = `${this.url(owner)}?version=${version}`;
    return (await firstValueFrom(this.http.delete<{ data: Pricing }>(url))).data;
  }

  private url(owner: PriceOwner): string {
    return `${API}/workspace/${owner.kind}/${encodeURIComponent(owner.id)}/price`;
  }
}
