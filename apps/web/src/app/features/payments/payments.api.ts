import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { AccessTarget, FileLink, StudentPayment, TransferCheckout } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** What a student sends with a receipt. */
export interface ReceiptInput {
  target: AccessTarget;
  accountId: string;
  pricePiasters: number;
  reference: string;
  sender: string;
  picture: Blob;
}

/** A student paying by transfer (M2.3). */
@Injectable({ providedIn: 'root' })
export class PaymentsApi {
  private readonly http = inject(HttpClient);

  async checkout(slug: string, { kind, id }: AccessTarget): Promise<TransferCheckout> {
    const part = kind === 'COURSE' ? 'courses' : 'books';
    const url = `${API}/learn/t/${encodeURIComponent(slug)}/${part}/${encodeURIComponent(id)}/checkout`;
    return (await firstValueFrom(this.http.get<{ data: TransferCheckout }>(url))).data;
  }

  async submit(slug: string, input: ReceiptInput): Promise<StudentPayment> {
    const body = new FormData();
    body.set('kind', input.target.kind);
    body.set('targetId', input.target.id);
    body.set('accountId', input.accountId);
    body.set('pricePiasters', String(input.pricePiasters));
    body.set('reference', input.reference);
    body.set('sender', input.sender);
    body.set('receipt', input.picture, 'receipt');
    const url = `${API}/learn/t/${encodeURIComponent(slug)}/payments`;
    return (await firstValueFrom(this.http.post<{ data: StudentPayment }>(url, body))).data;
  }

  /** Every payment of the student, newest first. */
  async mine(): Promise<StudentPayment[]> {
    const url = `${API}/learn/payments`;
    return (await firstValueFrom(this.http.get<{ data: StudentPayment[] }>(url))).data;
  }

  /** A short-lived address of the student's own receipt. */
  async image(id: string): Promise<FileLink> {
    const url = `${API}/learn/payments/${encodeURIComponent(id)}/image`;
    return (await firstValueFrom(this.http.get<{ data: FileLink }>(url))).data;
  }

  async cancel(id: string, version: number): Promise<void> {
    const url = `${API}/learn/payments/${encodeURIComponent(id)}/cancel`;
    await firstValueFrom(this.http.post(url, { version }));
  }
}
