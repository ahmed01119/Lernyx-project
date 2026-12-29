import { HttpClient } from '@angular/common/http';
import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import type { AuthResult, CurrentUser, OtpChallenge } from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API, toApiError } from '../api/api-error';
import { LANG_STORAGE_KEY, LanguageService } from '../i18n/language.service';
import { webDevice } from './device';

export type AuthStatus = 'unknown' | 'anonymous' | 'authenticated';

/** An OTP step in progress, kept in sessionStorage so a page refresh does not lose it. */
export interface PendingChallenge {
  purpose: 'signin' | 'reset';
  reason?: 'VERIFY_ACCOUNT' | 'NEW_DEVICE';
  challenge: OtpChallenge;
}

/** Readable cookie the API sets next to the refresh cookie; its presence means a session may exist. */
const CSRF_COOKIE = 'lernova_csrf';
const CHALLENGE_KEY = 'lx.challenge';

/**
 * The web session (section 10). The access token lives in memory only; the refresh token is an
 * httpOnly cookie set by the API and renewed through /auth/refresh with the CSRF double-submit header.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);
  private readonly language = inject(LanguageService);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));

  private token: string | null = null;
  private refreshing: Promise<boolean> | null = null;

  readonly status = signal<AuthStatus>('unknown');
  readonly user = signal<CurrentUser | null>(null);
  readonly pending = signal<PendingChallenge | null>(this.loadPending());

  accessToken(): string | null {
    return this.token;
  }

  csrfToken(): string | null {
    const match = new RegExp(`(?:^|; )${CSRF_COOKIE}=([^;]*)`).exec(this.document.cookie);
    return match ? decodeURIComponent(match[1]) : null;
  }

  /** On start-up: resumes the session from the refresh cookie, if there is one. */
  async restore(): Promise<void> {
    if (!this.browser) return;
    if (!this.csrfToken()) {
      this.status.set('anonymous');
      return;
    }
    await this.refresh();
  }

  /** Renews the access token. Concurrent callers share one request. */
  refresh(): Promise<boolean> {
    this.refreshing ??= firstValueFrom(
      this.http.post<{ data: AuthResult }>(`${API}/auth/refresh`, {}),
    )
      .then((res) => {
        this.accept(res.data);
        return this.status() === 'authenticated';
      })
      .catch(() => {
        this.clear();
        return false;
      })
      .finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  login(identifier: string, password: string): Promise<AuthResult['status']> {
    return this.call('/auth/login', { identifier, password, device: this.device() });
  }

  register(input: {
    fullName: string;
    identifier: string;
    password: string;
    accountType: 'STUDENT' | 'TEACHER' | 'PARENT';
  }): Promise<AuthResult['status']> {
    return this.call('/auth/register', {
      ...input,
      acceptTerms: true,
      locale: this.language.lang(),
      device: this.device(),
    });
  }

  async verify(code: string): Promise<void> {
    const pending = this.pending();
    if (!pending) throw toApiError(null);
    await this.call('/auth/otp/verify', {
      verificationId: pending.challenge.verificationId,
      code,
      device: this.device(),
    });
  }

  async resend(): Promise<void> {
    const pending = this.pending();
    if (!pending) return;
    const challenge = await this.post<OtpChallenge>('/auth/otp/resend', {
      verificationId: pending.challenge.verificationId,
    });
    this.setPending({ ...pending, challenge });
  }

  async forgotPassword(identifier: string): Promise<void> {
    const challenge = await this.post<OtpChallenge>('/auth/password/forgot', { identifier });
    this.setPending({ purpose: 'reset', challenge });
  }

  async resetPassword(code: string, newPassword: string): Promise<void> {
    const pending = this.pending();
    if (!pending) throw toApiError(null);
    try {
      await firstValueFrom(
        this.http.post(`${API}/auth/password/reset`, {
          verificationId: pending.challenge.verificationId,
          code,
          newPassword,
        }),
      );
    } catch (error) {
      throw toApiError(error);
    }
    this.setPending(null);
  }

  async logout(): Promise<void> {
    await firstValueFrom(this.http.post(`${API}/auth/logout`, {})).catch(() => undefined);
    this.clear();
  }

  /** Forgets the session locally (after logout, or when the server ends it). */
  clear(): void {
    this.token = null;
    this.user.set(null);
    this.status.set('anonymous');
  }

  setPending(pending: PendingChallenge | null): void {
    this.pending.set(pending);
    if (!this.browser) return;
    if (pending) sessionStorage.setItem(CHALLENGE_KEY, JSON.stringify(pending));
    else sessionStorage.removeItem(CHALLENGE_KEY);
  }

  private async call(path: string, body: unknown): Promise<AuthResult['status']> {
    const result = await this.post<AuthResult>(path, body);
    this.accept(result);
    return result.status;
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    try {
      return (await firstValueFrom(this.http.post<{ data: T }>(`${API}${path}`, body))).data;
    } catch (error) {
      throw toApiError(error);
    }
  }

  private accept(result: AuthResult): void {
    if (result.status === 'OTP_REQUIRED') {
      this.setPending({ purpose: 'signin', reason: result.reason, challenge: result.challenge });
      return;
    }
    this.token = result.accessToken;
    this.user.set(result.user);
    this.status.set('authenticated');
    this.setPending(null);
    // The account's language applies until the user picks one on this device.
    if (this.browser && !localStorage.getItem(LANG_STORAGE_KEY)) {
      this.language.set(result.user.locale);
    }
  }

  private device() {
    return webDevice(localStorage, navigator.userAgent);
  }

  private loadPending(): PendingChallenge | null {
    if (!this.browser) return null;
    try {
      const raw = sessionStorage.getItem(CHALLENGE_KEY);
      return raw ? (JSON.parse(raw) as PendingChallenge) : null;
    } catch {
      return null;
    }
  }
}
