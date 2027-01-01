import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import type { SafetyCase, SafetyCasePage, SafetyTab } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

const BASE = `${API}/admin/safety-cases`;

/** Conversations closed for a student's safety (D123), for the Super Admin. */
@Injectable({ providedIn: 'root' })
export class SafetyApi {
  private readonly http = inject(HttpClient);

  /** New cases, for the admin menu. */
  readonly waiting = signal(0);

  async refreshWaiting(): Promise<void> {
    try {
      const url = `${BASE}/summary`;
      const got = await firstValueFrom(this.http.get<{ data: { waiting: number } }>(url));
      this.waiting.set(got.data.waiting);
    } catch {
      // The page itself reports what does not work.
    }
  }

  list(tab: SafetyTab, page: number): Promise<SafetyCasePage> {
    return firstValueFrom(this.http.get<SafetyCasePage>(BASE, { params: { tab, page } }));
  }

  /** Each opening is logged. */
  async open(id: string): Promise<SafetyCase> {
    return (await firstValueFrom(this.http.get<{ data: SafetyCase }>(one(id)))).data;
  }

  async show(id: string): Promise<SafetyCase> {
    return (await firstValueFrom(this.http.post<{ data: SafetyCase }>(`${one(id)}/show`, {}))).data;
  }

  async handle(id: string, note: string): Promise<SafetyCase> {
    const url = `${one(id)}/handle`;
    return (await firstValueFrom(this.http.post<{ data: SafetyCase }>(url, { note }))).data;
  }
}

const one = (id: string) => `${BASE}/${encodeURIComponent(id)}`;
