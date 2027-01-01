import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AccessTarget,
  AccessTargetOption,
  AccessTerms,
  Bundle,
  InstallmentTerms,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface BundleFields {
  title: string;
  description: string | null;
  items: AccessTarget[];
  pricePiasters: number;
  access: AccessTerms;
  installments: InstallmentTerms | null;
  giftable: boolean;
}

/** The team's bundles (M8.2). Every change answers with the whole list. */
@Injectable({ providedIn: 'root' })
export class BundlesApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/bundles`;

  async list(): Promise<Bundle[]> {
    return (await firstValueFrom(this.http.get<{ data: Bundle[] }>(this.base))).data;
  }

  /** The courses and books that can go in a bundle. */
  async targets(): Promise<AccessTargetOption[]> {
    const url = `${this.base}/targets`;
    return (await firstValueFrom(this.http.get<{ data: AccessTargetOption[] }>(url))).data;
  }

  async create(fields: BundleFields): Promise<Bundle[]> {
    return (await firstValueFrom(this.http.post<{ data: Bundle[] }>(this.base, fields))).data;
  }

  async save(b: Bundle, change: Partial<BundleFields & { onSale: boolean }>): Promise<Bundle[]> {
    const { title, description, pricePiasters, access, installments, giftable, onSale, version } =
      b;
    const items = b.items.map(({ kind, id }) => ({ kind, id }));
    const body = {
      title,
      description,
      items,
      pricePiasters,
      access,
      installments,
      giftable,
      onSale,
      version,
      ...change,
    };
    const url = `${this.base}/${encodeURIComponent(b.id)}`;
    return (await firstValueFrom(this.http.put<{ data: Bundle[] }>(url, body))).data;
  }
}
