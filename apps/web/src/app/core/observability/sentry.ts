import { ErrorHandler, type Provider } from '@angular/core';
import { redactEvent, redactPii } from '@edu/shared';

/** Settings the server injects at runtime through /app-config.js (src/server.ts). */
export interface RuntimeConfig {
  sentryDsn?: string;
  environment?: string;
  release?: string;
  /** Where people write to Lernova. */
  supportEmail?: string;
  /** Who answers for Lernova, named in the terms and the privacy policy. */
  operatorName?: string;
  operatorAddress?: string;
  /** In the phone app: which projects were built with their Firebase file (M11.3). */
  push?: { ANDROID: boolean; IOS: boolean };
  /** The API's address, in the phone app only (apps/mobile/scripts/web.mjs). */
  apiOrigin?: string;
}

declare global {
  interface Window {
    __LX_CONFIG__?: RuntimeConfig;
  }
}

/**
 * Starts browser error reporting (Sentry, D55) when the server provides a DSN, and returns the
 * providers that route Angular errors to it. Same privacy rules as the API: nothing personal is
 * collected, and phone numbers and emails are removed from what is sent.
 */
export async function startErrorReporting(config: RuntimeConfig | undefined): Promise<Provider[]> {
  if (!config?.sentryDsn) return [];
  // Loaded only when reporting is on, so it stays out of the bundle otherwise.
  const Sentry = await import('@sentry/angular');
  Sentry.init({
    dsn: config.sentryDsn,
    environment: config.environment,
    release: config.release,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
    },
    tracesSampleRate: 0,
    beforeSend: (event) => redactEvent(event),
    beforeBreadcrumb: (crumb) => {
      if (crumb.message) crumb.message = redactPii(crumb.message);
      return crumb;
    },
  });
  return [{ provide: ErrorHandler, useValue: Sentry.createErrorHandler() }];
}
