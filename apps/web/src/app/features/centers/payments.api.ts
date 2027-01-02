import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type {
  CollectRequest,
  CollectResult,
  DiscountRequest,
  PrintedReceipt,
  StudentAccount,
} from '@edu/shared';
import { firstValueFrom, type Observable } from 'rxjs';
import { API } from '../../core/api/api-error';

/** Cash at a center's desk (M5.8): a student's statement, receipts, voids and discounts. */
@Injectable({ providedIn: 'root' })
export class PaymentsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace`;

  private async data<T>(call: Observable<{ data: T }>): Promise<T> {
    return (await firstValueFrom(call)).data;
  }

  account(studentId: string): Promise<StudentAccount> {
    return this.data(
      this.http.get<{ data: StudentAccount }>(`${this.base}/center-students/${studentId}/account`),
    );
  }

  collect(studentId: string, body: CollectRequest): Promise<CollectResult> {
    return this.data(
      this.http.post<{ data: CollectResult }>(
        `${this.base}/center-students/${studentId}/receipts`,
        body,
      ),
    );
  }

  voidReceipt(id: string, reason: string): Promise<StudentAccount> {
    return this.data(
      this.http.post<{ data: StudentAccount }>(`${this.base}/center-receipts/${id}/void`, {
        reason,
      }),
    );
  }

  discount(dueId: string, body: DiscountRequest): Promise<StudentAccount> {
    return this.data(
      this.http.post<{ data: StudentAccount }>(`${this.base}/center-dues/${dueId}/discount`, body),
    );
  }

  printed(id: string): Promise<PrintedReceipt> {
    return this.data(this.http.get<{ data: PrintedReceipt }>(`${this.base}/center-receipts/${id}`));
  }
}
