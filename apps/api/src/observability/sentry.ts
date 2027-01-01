import { redactEvent, redactPii } from '@edu/shared';
import * as Sentry from '@sentry/node';
import type { Env } from '../config/env.js';

/** What the SDK may collect by itself (the web app uses the same settings). */
const SAFE_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
} satisfies NonNullable<Sentry.NodeOptions['dataCollection']>;

/**
 * Error reporting (Sentry, D55). Off unless SENTRY_DSN is set. Errors only: no performance tracing,
 * no request bodies, and personal data removed before anything is sent (section 14).
 */
export function initSentry(env: Env): void {
  if (!env.SENTRY_DSN) return;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.APP_ENV,
    release: env.APP_VERSION,
    // Collect nothing personal: no user fields, cookies, headers, bodies, query strings, local
    // variables (they may hold passwords or phone numbers) or database query data.
    dataCollection: SAFE_DATA_COLLECTION,
    tracesSampleRate: 0,
    beforeSend: (event) => redactEvent(event),
    beforeBreadcrumb: (crumb) => {
      if (crumb.message) crumb.message = redactPii(crumb.message);
      return crumb;
    },
  });
}

/** Reports an unexpected error with the request id, so the report and the log line can be matched. */
export function reportError(error: unknown, traceId?: string): void {
  Sentry.withScope((scope) => {
    if (traceId) scope.setTag('trace_id', traceId);
    Sentry.captureException(error);
  });
}
