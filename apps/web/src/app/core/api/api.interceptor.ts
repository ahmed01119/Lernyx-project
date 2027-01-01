import {
  type HttpErrorResponse,
  type HttpInterceptorFn,
  type HttpRequest,
} from '@angular/common/http';
import { inject, InjectionToken, REQUEST } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { LanguageService } from '../i18n/language.service';
import { WorkspaceContext } from '../workspace/workspace-context';
import { API } from './api-error';

/**
 * Where the server-side renderer reaches the API (`API_INTERNAL_URL`, default the local API).
 * Only the server provides it; in the browser API calls stay relative to the page.
 */
export const SERVER_API_ORIGIN = new InjectionToken<string | null>('SERVER_API_ORIGIN', {
  factory: () => null,
});

const CSRF_HEADER = 'x-csrf-token';
const WORKSPACE_HEADER = 'x-workspace-id';
/** Codes after which a refresh is worth trying; any other 401 is final. */
const RETRYABLE = new Set(['UNAUTHENTICATED', 'AUTH_SESSION_EXPIRED']);

/**
 * Adds what every API call needs (access token, language, active workspace, CSRF header for the
 * cookie-based auth endpoints) and renews an expired access token once before giving up.
 */
export const apiInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith(API)) return next(req);
  const serverOrigin = inject(SERVER_API_ORIGIN);
  if (serverOrigin) {
    // Rendering a public page: no session here. The visitor's address goes along, so the API's
    // per-address limits count the visitor, not this server.
    const forwardedFor = inject(REQUEST, { optional: true })?.headers.get('x-forwarded-for');
    const language = inject(LanguageService);
    let headers = req.headers.set('accept-language', language.lang());
    if (forwardedFor) headers = headers.set('x-forwarded-for', forwardedFor);
    return next(req.clone({ url: `${serverOrigin}${req.url}`, headers }));
  }
  const auth = inject(AuthService);
  const language = inject(LanguageService);
  const workspace = inject(WorkspaceContext);
  const router = inject(Router);

  const decorate = (request: HttpRequest<unknown>): HttpRequest<unknown> => {
    let headers = request.headers.set('accept-language', language.lang());
    const token = auth.accessToken();
    if (token) headers = headers.set('authorization', `Bearer ${token}`);
    const workspaceId = workspace.id();
    if (workspaceId) headers = headers.set(WORKSPACE_HEADER, workspaceId);
    if (request.url.startsWith(`${API}/auth/`)) {
      const csrf = auth.csrfToken();
      if (csrf) headers = headers.set(CSRF_HEADER, csrf);
    }
    return request.clone({ headers, withCredentials: true });
  };

  return next(decorate(req)).pipe(
    catchError((error: HttpErrorResponse) => {
      const code = (error.error as { code?: string } | null)?.code ?? '';
      const isAuthCall = req.url.startsWith(`${API}/auth/`);
      if (error.status !== 401 || isAuthCall || !RETRYABLE.has(code)) {
        return throwError(() => error);
      }
      return from(auth.refresh()).pipe(
        switchMap((ok) => {
          if (ok) return next(decorate(req));
          // Still signed in on a phone that only lost its connection.
          if (auth.status() === 'anonymous') {
            void router.navigate(['/auth/login'], { queryParams: { next: router.url } });
          }
          return throwError(() => error);
        }),
      );
    }),
  );
};
