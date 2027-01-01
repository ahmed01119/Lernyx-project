import { HttpClient } from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import type { AdminSession } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API } from '../api/api-error';
import { AuthService } from '../auth/auth.service';

const NOT_ADMIN: AdminSession = { isAdmin: false, mfaVerified: false, mfaExpiresAt: null };

/**
 * Whether the signed-in user is a Super Admin, and whether this device passed the TOTP check
 * (section 10.7). Asked once per account and kept until the account changes; the API still checks
 * every admin call.
 */
@Injectable({ providedIn: 'root' })
export class AdminAccess {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  /** The answer, with the account it belongs to. */
  private readonly state = signal<{ userId: string; session: AdminSession } | null>(null);

  private readonly current = computed(() => {
    const state = this.state();
    return state && state.userId === this.auth.user()?.id ? state.session : null;
  });
  readonly isAdmin = computed(() => this.current()?.isAdmin ?? false);

  /** The session state, asked of the API unless already known for this account. */
  async load(force = false): Promise<AdminSession> {
    const userId = this.auth.user()?.id;
    if (!userId) return NOT_ADMIN;
    const known = this.current();
    if (known && !force && !this.expired(known)) return known;
    try {
      const session = (
        await firstValueFrom(this.http.get<{ data: AdminSession }>(`${API}/admin/session`))
      ).data;
      this.state.set({ userId, session });
      return session;
    } catch {
      // Unknown counts as "not admin" for now, but is not kept: the next call asks again.
      return NOT_ADMIN;
    }
  }

  /** Checks a 6-digit code from the authenticator app; throws the API error when refused. */
  async verify(code: string): Promise<AdminSession> {
    const session = (
      await firstValueFrom(
        this.http.post<{ data: AdminSession }>(`${API}/admin/session/verify`, { code }),
      )
    ).data;
    const userId = this.auth.user()?.id;
    if (userId) this.state.set({ userId, session });
    return session;
  }

  /** The 12-hour check lapsed on the server (an admin call answered ADMIN_MFA_REQUIRED). */
  lapsed(): void {
    const state = this.state();
    if (state) {
      this.state.set({
        ...state,
        session: { ...state.session, mfaVerified: false, mfaExpiresAt: null },
      });
    }
  }

  private expired(session: AdminSession): boolean {
    return (
      session.mfaVerified &&
      !!session.mfaExpiresAt &&
      Date.parse(session.mfaExpiresAt) <= Date.now()
    );
  }
}
