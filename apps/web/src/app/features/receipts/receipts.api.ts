import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import type {
  ReceiptDetail,
  ReceiptItem,
  ReceiptSummary,
  RejectReason,
  TransferAccount,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

export type TransferAccountInput = Pick<TransferAccount, 'method' | 'account' | 'holderName'>;

/** The team's side of payments by transfer (M2.3): receipts to review, and where money goes. */
@Injectable({ providedIn: 'root' })
export class ReceiptsApi {
  private readonly http = inject(HttpClient);
  private readonly receipts = `${API}/workspace/receipts`;
  private readonly accountsUrl = `${API}/workspace/transfer-accounts`;

  /** Receipts waiting for an answer and the plan's room, kept for the menu's count. */
  readonly summary = signal<ReceiptSummary | null>(null);

  /** Reads the count again. Only a hint in the menu, so a failure changes nothing. */
  async refreshSummary(): Promise<void> {
    try {
      const url = `${this.receipts}/summary`;
      this.summary.set((await firstValueFrom(this.http.get<{ data: ReceiptSummary }>(url))).data);
    } catch {
      // The page itself reports what does not work.
    }
  }

  async list(state: 'waiting' | 'answered'): Promise<ReceiptItem[]> {
    const params = { state };
    return (await firstValueFrom(this.http.get<{ data: ReceiptItem[] }>(this.receipts, { params })))
      .data;
  }

  async detail(id: string): Promise<ReceiptDetail> {
    const url = `${this.receipts}/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.get<{ data: ReceiptDetail }>(url))).data;
  }

  async approve(id: string, version: number): Promise<ReceiptDetail> {
    return this.answer(id, 'approve', { version });
  }

  async reject(
    id: string,
    body: { version: number; reason: RejectReason; note?: string },
  ): Promise<ReceiptDetail> {
    return this.answer(id, 'reject', body);
  }

  async accounts(): Promise<TransferAccount[]> {
    return (await firstValueFrom(this.http.get<{ data: TransferAccount[] }>(this.accountsUrl)))
      .data;
  }

  async addAccount(input: TransferAccountInput): Promise<TransferAccount> {
    return (
      await firstValueFrom(this.http.post<{ data: TransferAccount }>(this.accountsUrl, input))
    ).data;
  }

  async saveAccount(
    id: string,
    input: TransferAccountInput & { active: boolean; version: number },
  ): Promise<TransferAccount> {
    const url = `${this.accountsUrl}/${encodeURIComponent(id)}`;
    return (await firstValueFrom(this.http.put<{ data: TransferAccount }>(url, input))).data;
  }

  private async answer(id: string, action: string, body: object): Promise<ReceiptDetail> {
    const url = `${this.receipts}/${encodeURIComponent(id)}/${action}`;
    const answer = await firstValueFrom(this.http.post<{ data: ReceiptDetail }>(url, body));
    void this.refreshSummary();
    return answer.data;
  }
}
