import { HttpClient } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import type { AddressCheck, AdminPlatform, OwnPlatform, OwnPlatformInput } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api/api-error';

/** A teacher's own platform (M2.5a): the owner's form and the Super Admin's decisions. */
@Injectable({ providedIn: 'root' })
export class OwnPlatformApi {
  private readonly http = inject(HttpClient);
  private readonly base = `${API}/workspace/own-platform`;
  private readonly admin = `${API}/admin/platforms`;

  /** Requests waiting for the Super Admin, for the menu's count. */
  readonly waiting = signal(0);

  async get(): Promise<OwnPlatform> {
    return (await firstValueFrom(this.http.get<{ data: OwnPlatform }>(this.base))).data;
  }

  async check(address: string): Promise<AddressCheck> {
    const url = `${this.base}/address`;
    const answer = this.http.get<{ data: AddressCheck }>(url, { params: { address } });
    return (await firstValueFrom(answer)).data;
  }

  async save(input: OwnPlatformInput): Promise<OwnPlatform> {
    return (await firstValueFrom(this.http.put<{ data: OwnPlatform }>(this.base, input))).data;
  }

  /** The cropped square; its type travels as the request's Content-Type. */
  async setLogo(logo: Blob): Promise<OwnPlatform> {
    const url = `${this.base}/logo`;
    return (await firstValueFrom(this.http.put<{ data: OwnPlatform }>(url, logo))).data;
  }

  async list(state: 'pending' | 'live' | 'all'): Promise<AdminPlatform[]> {
    const answer = this.http.get<{ data: AdminPlatform[] }>(this.admin, { params: { state } });
    return (await firstValueFrom(answer)).data;
  }

  async decide(p: AdminPlatform, approve: boolean, reason: string): Promise<AdminPlatform> {
    const url = `${this.admin}/${encodeURIComponent(p.workspace.id)}/decide`;
    const body = { version: p.version, approve, reason };
    const answer = await firstValueFrom(this.http.post<{ data: AdminPlatform }>(url, body));
    void this.refreshWaiting();
    return answer.data;
  }

  async suspend(p: AdminPlatform, suspend: boolean, reason: string): Promise<AdminPlatform> {
    const url = `${this.admin}/${encodeURIComponent(p.workspace.id)}/suspend`;
    const body = { version: p.version, suspend, reason };
    return (await firstValueFrom(this.http.post<{ data: AdminPlatform }>(url, body))).data;
  }

  /** Only a hint in the menu, so a failure changes nothing. */
  async refreshWaiting(): Promise<void> {
    try {
      const url = `${this.admin}/summary`;
      const answer = await firstValueFrom(this.http.get<{ data: { waiting: number } }>(url));
      this.waiting.set(answer.data.waiting);
    } catch {
      // The page itself reports what does not work.
    }
  }
}
