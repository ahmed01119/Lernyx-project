import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import type {
  BookingDecision,
  ConfirmBookingInput,
  DeclineBookingInput,
  DeskBookings,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** Booking requests from the center's page, for the desk (M5.5d). */
@Injectable({ providedIn: 'root' })
export class BookingsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/bookings`;

  /** Requests waiting, for the number beside the menu item; null until asked. */
  readonly waiting = signal<number | null>(null);

  async list(): Promise<DeskBookings> {
    const result = (await firstValueFrom(this.http.get<{ data: DeskBookings }>(this.base))).data;
    this.waiting.set(result.items.length);
    return result;
  }

  async refreshWaiting(): Promise<void> {
    try {
      const url = `${this.base}/waiting`;
      const { count } = (await firstValueFrom(this.http.get<{ data: { count: number } }>(url)))
        .data;
      this.waiting.set(count);
    } catch {
      // The number stays as it was.
    }
  }

  async confirm(id: string, body: ConfirmBookingInput): Promise<BookingDecision> {
    const url = `${this.base}/${id}/confirm`;
    const result = (await firstValueFrom(this.http.post<{ data: BookingDecision }>(url, body)))
      .data;
    this.waiting.set(result.items.length);
    return result;
  }

  async decline(id: string, body: DeclineBookingInput): Promise<DeskBookings> {
    const url = `${this.base}/${id}/decline`;
    const result = (await firstValueFrom(this.http.post<{ data: DeskBookings }>(url, body))).data;
    this.waiting.set(result.items.length);
    return result;
  }
}
