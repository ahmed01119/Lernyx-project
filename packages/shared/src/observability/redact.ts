// Removes personal data before an error report leaves our servers or the browser (section 14:
// privacy; Sentry, D55). Phone numbers and email addresses are the identifiers we hold, so they are
// replaced wherever they may appear in free text: messages, exception values, breadcrumbs.

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// 9 to 15 digits in a row, optionally with a leading +: mobile numbers in any form we store.
const PHONE = /\+?\d{9,15}\b/g;

/** Replaces email addresses and phone numbers in `text`. */
export function redactPii(text: string): string {
  return text.replace(EMAIL, '[email]').replace(PHONE, '[phone]');
}

/** The parts of an error event (Sentry's shape) that may carry personal data. */
export interface RedactableEvent {
  message?: string;
  exception?: { values?: { value?: string }[] };
  request?: {
    cookies?: unknown;
    data?: unknown;
    query_string?: unknown;
    headers?: Record<string, string>;
    url?: string;
  };
  user?: { id?: string | number } & Record<string, unknown>;
  breadcrumbs?: { message?: string; data?: Record<string, unknown> }[];
}

const SECRET_HEADERS = new Set(['authorization', 'cookie', 'x-csrf-token', 'set-cookie']);

function redactValue(value: unknown): unknown {
  return typeof value === 'string' ? redactPii(value) : value;
}

/**
 * Strips personal data from an error event: request bodies, cookies, query strings and secret
 * headers are dropped; the user keeps only an id; free text is passed through `redactPii`.
 */
export function redactEvent<T extends RedactableEvent>(event: T): T {
  if (event.message) event.message = redactPii(event.message);
  for (const ex of event.exception?.values ?? []) {
    if (ex.value) ex.value = redactPii(ex.value);
  }
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.query_string;
    if (event.request.url) event.request.url = redactPii(event.request.url.split('?')[0] ?? '');
    const headers = event.request.headers;
    if (headers) {
      for (const name of Object.keys(headers)) {
        if (SECRET_HEADERS.has(name.toLowerCase())) delete headers[name];
      }
    }
  }
  if (event.user) event.user = event.user.id === undefined ? {} : { id: event.user.id };
  for (const crumb of event.breadcrumbs ?? []) {
    if (crumb.message) crumb.message = redactPii(crumb.message);
    if (crumb.data) {
      for (const key of Object.keys(crumb.data)) crumb.data[key] = redactValue(crumb.data[key]);
    }
  }
  return event;
}
