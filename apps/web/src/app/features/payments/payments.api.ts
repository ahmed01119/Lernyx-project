import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  CouponQuote,
  FileLink,
  SaleTarget,
  StudentPayment,
  TransferCheckout,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** What a student sends with a receipt. */
export interface ReceiptInput {
  target: SaleTarget;
  /** The bundle as the student saw it (M8.2); null for a course or book. */
  bundleVersion: number | null;
  accountId: string;
  pricePiasters: number;
  reference: string;
  sender: string;
  coupon: string | null;
  /** Paying one part (M8.3); with the first, the terms the student saw. */
  installment: { no: number; count?: number; everyDays?: number } | null;
  /** Paid for somebody else (M8.4). */
  gift: boolean;
  /** Whose link brought the student (M8.5). */
  referral: string | null;
  picture: Blob;
}

/** What each kind is called in addresses: /t/:slug/c/…, /learn/pay/:slug/c/… */
export const TARGET_PART = { COURSE: 'c', BOOK: 'b', BUNDLE: 'p' } as const;

/** A student paying by transfer (M2.3). */
@Injectable({ providedIn: 'root' })
export class PaymentsApi {
  private readonly http = inject(HttpClient);

  async checkout(slug: string, { kind, id }: SaleTarget, gift = false): Promise<TransferCheckout> {
    const part = { COURSE: 'courses', BOOK: 'books', BUNDLE: 'bundles' }[kind];
    const url = `${API}/learn/t/${encodeURIComponent(slug)}/${part}/${encodeURIComponent(id)}/checkout`;
    const params = gift ? { gift: 'true' } : undefined;
    const res = this.http.get<{ data: TransferCheckout }>(url, { params });
    return (await firstValueFrom(res)).data;
  }

  /** What a coupon makes the price (M8.1). */
  async tryCoupon(
    slug: string,
    { kind, id }: SaleTarget,
    code: string,
    gift: boolean,
  ): Promise<CouponQuote> {
    const url = `${API}/learn/t/${encodeURIComponent(slug)}/coupon`;
    const body = { target: { kind, id }, code, gift };
    return (await firstValueFrom(this.http.post<{ data: CouponQuote }>(url, body))).data;
  }

  async submit(slug: string, input: ReceiptInput): Promise<StudentPayment> {
    const body = new FormData();
    body.set('kind', input.target.kind);
    body.set('targetId', input.target.id);
    body.set('accountId', input.accountId);
    body.set('pricePiasters', String(input.pricePiasters));
    body.set('reference', input.reference);
    body.set('sender', input.sender);
    if (input.bundleVersion !== null) body.set('bundleVersion', String(input.bundleVersion));
    if (input.coupon) body.set('coupon', input.coupon);
    if (input.installment) {
      const { no, count, everyDays } = input.installment;
      body.set('installmentNo', String(no));
      if (count) body.set('installmentCount', String(count));
      if (everyDays) body.set('installmentDays', String(everyDays));
    }
    if (input.gift) body.set('gift', 'true');
    if (input.referral) body.set('referral', input.referral);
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
