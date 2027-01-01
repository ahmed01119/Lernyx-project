import { type HttpErrorResponse, type HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { inject, Injector } from '@angular/core';
import { APP_PLATFORM_HEADER, APP_VERSION_HEADER } from '@edu/shared';
import { catchError, map, throwError } from 'rxjs';
import { API } from '../core/api/api-error';
import { NATIVE_APP } from '../core/native/native-app';
import { AppGate } from './app-gate';

/**
 * Addresses of files in the API's answers may start at its root (`/api/v1/media/…`). On the
 * website that is the page's own address; inside the app they need the API's.
 */
export function withOrigin(value: unknown, origin: string): unknown {
  if (typeof value === 'string') return value.startsWith(`${API}/`) ? origin + value : value;
  if (Array.isArray(value)) return value.map((v) => withOrigin(v, origin));
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withOrigin(v, origin)]));
  }
  return value;
}

/** Sends the app's calls to the API's address, with its name and version, and without cookies. */
export const nativeInterceptor: HttpInterceptorFn = (req, next) => {
  const native = inject(NATIVE_APP);
  if (!native || !req.url.startsWith(API)) return next(req);
  // Asked for only when needed: the gate itself signs in through here.
  const injector = inject(Injector);
  const call = req.clone({
    url: native.apiOrigin + req.url,
    withCredentials: false,
    setHeaders: {
      [APP_PLATFORM_HEADER]: native.platform,
      [APP_VERSION_HEADER]: native.version,
    },
  });
  return next(call).pipe(
    map((event) =>
      event instanceof HttpResponse && req.responseType === 'json'
        ? event.clone({ body: withOrigin(event.body, native.apiOrigin) })
        : event,
    ),
    catchError((error: HttpErrorResponse) => {
      if ((error.error as { code?: string } | null)?.code === 'APP_UPDATE_REQUIRED') {
        injector.get(AppGate).state.set('update');
      }
      return throwError(() => error);
    }),
  );
};
