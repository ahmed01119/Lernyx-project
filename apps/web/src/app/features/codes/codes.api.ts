import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  AccessTarget,
  AccessTargetOption,
  AccessTerms,
  CodeBatch,
  CodeBatchDetail,
  CodeExport,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

export interface BatchFields {
  target: AccessTarget;
  count: number;
  label: string;
  access: AccessTerms;
  redeemBy: string | null;
}

/** Prepaid code batches (M2.2a). */
@Injectable({ providedIn: 'root' })
export class CodesApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/code-batches`;

  async list(): Promise<CodeBatch[]> {
    return (await firstValueFrom(this.http.get<{ data: CodeBatch[] }>(this.base))).data;
  }

  async targets(): Promise<AccessTargetOption[]> {
    const url = `${this.base}/targets`;
    return (await firstValueFrom(this.http.get<{ data: AccessTargetOption[] }>(url))).data;
  }

  async create(fields: BatchFields): Promise<CodeBatch> {
    return (await firstValueFrom(this.http.post<{ data: CodeBatch }>(this.base, fields))).data;
  }

  async detail(id: string): Promise<CodeBatchDetail> {
    const url = `${this.base}/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.get<{ data: CodeBatchDetail }>(url))).data;
  }

  /** The codes in full (audited on the server). */
  async export(id: string): Promise<CodeExport> {
    const url = `${this.base}/${encodeURIComponent(id)}/export`;
    return (await firstValueFrom(this.http.get<{ data: CodeExport }>(url))).data;
  }

  async disableBatch(id: string, version: number): Promise<CodeBatch> {
    const url = `${this.base}/${encodeURIComponent(id)}/disable`;
    return (await firstValueFrom(this.http.post<{ data: CodeBatch }>(url, { version }))).data;
  }

  async disableCode(id: string, version: number): Promise<void> {
    const url = `${API}/workspace/access-codes/${encodeURIComponent(id)}/disable`;
    await firstValueFrom(this.http.post(url, { version }));
  }
}
