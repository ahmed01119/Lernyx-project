import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import type { NotificationPage } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** In-app notifications (M4.2, D91): the signed-in person's own list and unread count. */
@Injectable({ providedIn: 'root' })
export class NotificationsApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/me/notifications`;

  /** Unread notifications, shown on the bell; null until first asked. */
  readonly unread = signal<number | null>(null);
  private askedAt = 0;

  async page(cursor?: string, limit = 20): Promise<NotificationPage> {
    const params: Record<string, string> = { limit: String(limit) };
    if (cursor) params['cursor'] = cursor;
    const page = await firstValueFrom(this.http.get<NotificationPage>(this.base, { params }));
    this.unread.set(page.unread);
    return page;
  }

  /** Asks for the unread count, at most once in `minGapMs`. Failures keep the last number. */
  async refreshUnread(minGapMs = 0): Promise<void> {
    if (Date.now() - this.askedAt < minGapMs) return;
    this.askedAt = Date.now();
    try {
      const res = await firstValueFrom(
        this.http.get<{ data: { unread: number } }>(`${this.base}/unread`),
      );
      this.unread.set(res.data.unread);
    } catch {
      // The bell is not worth an error message; the next ask tries again.
    }
  }

  /** Marks these as read, or every one when `ids` is left out. */
  async markRead(ids?: string[]): Promise<void> {
    const res = await firstValueFrom(
      this.http.post<{ data: { unread: number } }>(`${this.base}/read`, ids ? { ids } : {}),
    );
    this.unread.set(res.data.unread);
  }

  /** Forgets the count, e.g. on signing out. */
  reset(): void {
    this.unread.set(null);
    this.askedAt = 0;
  }
}
