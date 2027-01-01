import { HttpClient } from '@angular/common/http';
import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import type {
  AccountClosure,
  MyDataLink,
  AuthResult,
  CurrentUser,
  DeviceInfo,
  OtpChallenge,
} from '@edu/shared';
import { firstValueFrom } from 'rxjs';
import { API, toApiError } from '../api/api-error';
import { LANG_STORAGE_KEY, LanguageService } from '../i18n/language.service';
import { NATIVE_APP } from '../native/native-app';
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

/** Refused by the server, and not for being busy, limited or older than the app needs. */
const endsSession = (status: number) => status === 400 || status === 401 || status === 403;

/**
 * The web session (section 10). The access token lives in memory only; the refresh token is an
 * httpOnly cookie set by the API and renewed through /auth/refresh with the CSRF double-submit header.
 * In the phone app (M11.1) the refresh token is in the phone's secure storage and goes in the body.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);
  private readonly language = inject(LanguageService);
  private readonly native = inject(NATIVE_APP);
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

  /**
   * On start-up: resumes the session, if there is one. In the app without a connection the status
   * stays `unknown`, as the session is still there.
   */
  async restore(): Promise<void> {
    if (!this.browser) return;
    if (this.native ? !(await this.native.readToken()) : !this.csrfToken()) {
      this.status.set('anonymous');
      return;
    }
    await this.refresh();
  }

  /** Renews the access token. Concurrent callers share one request. */
  refresh(): Promise<boolean> {
    this.refreshing ??= this.renew().finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  private async renew(): Promise<boolean> {
    try {
      const res = await firstValueFrom(
        this.http.post<{ data: AuthResult }>(`${API}/auth/refresh`, await this.tokenBody()),
      );
      await this.accept(res.data);
      return this.status() === 'authenticated';
    } catch (error) {
      // A phone loses its connection often: only the server's word ends the session there.
      if (!this.native || endsSession(toApiError(error).status)) await this.end();
      return false;
    }
  }

  /** `restore`: also when the account was closed, which opens it again (M11.2). */
  login(identifier: string, password: string, restore = false): Promise<AuthResult['status']> {
    return this.call('/auth/login', { identifier, password, restore, device: this.device() });
  }

  /** Closes the account and signs out here too. Returns until when it can come back. */
  async closeAccount(password: string): Promise<string> {
    const { erasedAfter } = await this.post<AccountClosure>('/me/closure', { password });
    await this.logout();
    return erasedAfter;
  }

  /** A link to a file with everything kept about the signed-in person; works for minutes. */
  async myData(password: string): Promise<string> {
    return (await this.post<MyDataLink>('/me/data', { password })).url;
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
    await firstValueFrom(this.http.post(`${API}/auth/logout`, await this.tokenBody())).catch(
      () => undefined,
    );
    await this.end();
  }

  /** Forgets the session locally (after logout, or when the server ends it). */
  clear(): void {
    this.token = null;
    this.user.set(null);
    this.status.set('anonymous');
  }

  private async end(): Promise<void> {
    this.clear();
    await this.native?.saveToken(null);
  }

  /** The website's refresh token goes in its cookie; the app sends its own. */
  private async tokenBody(): Promise<{ refreshToken?: string }> {
    const refreshToken = await this.native?.readToken();
    return refreshToken ? { refreshToken } : {};
  }

  setPending(pending: PendingChallenge | null): void {
    this.pending.set(pending);
    if (!this.browser) return;
    if (pending) sessionStorage.setItem(CHALLENGE_KEY, JSON.stringify(pending));
    else sessionStorage.removeItem(CHALLENGE_KEY);
  }

  private async call(path: string, body: unknown): Promise<AuthResult['status']> {
    const result = await this.post<AuthResult>(path, body);
    await this.accept(result);
    return result.status;
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    try {
      return (await firstValueFrom(this.http.post<{ data: T }>(`${API}${path}`, body))).data;
    } catch (error) {
      throw toApiError(error);
    }
  }

  private async accept(result: AuthResult): Promise<void> {
    if (result.status === 'OTP_REQUIRED') {
      this.setPending({ purpose: 'signin', reason: result.reason, challenge: result.challenge });
      return;
    }
    // Kept first: the server has already replaced the old one.
    if (result.refreshToken) await this.native?.saveToken(result.refreshToken);
    this.token = result.accessToken;
    this.user.set(result.user);
    this.status.set('authenticated');
    this.setPending(null);
    // The account's language applies until the user picks one on this device.
    if (this.browser && !localStorage.getItem(LANG_STORAGE_KEY)) {
      this.language.set(result.user.locale);
    }
  }

  private device(): DeviceInfo {
    if (this.native) return { ...this.native.device, platform: this.native.platform };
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
