import { HttpErrorResponse } from '@angular/common/http';
import type { ProblemDetails } from '@edu/shared';

/** Base path of the API. The dev server proxies it to the API (proxy.conf.json). */
export const API = '/api/v1';

/** A failed API call reduced to what the UI needs: a stable code to translate, and field codes. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly fieldErrors: { field: string; code: string }[] = [],
    /** The whole answer, for what a code adds to it (e.g. `triesLeft`). */
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'ApiError';
  }

  /** Translation key of the message (`errors.<CODE>`). */
  get messageKey(): string {
    return `errors.${this.code}`;
  }

  fieldCode(field: string): string | undefined {
    return this.fieldErrors.find((e) => e.field === field)?.code;
  }
}

function isProblem(body: unknown): body is ProblemDetails {
  return (
    typeof body === 'object' && body !== null && typeof (body as ProblemDetails).code === 'string'
  );
}

export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) return new ApiError('NETWORK', 0);
    if (isProblem(error.error)) {
      return new ApiError(error.error.code, error.status, error.error.errors ?? [], error.error);
    }
    // No API answer at all (a proxy says the server is down or restarting): ask to retry shortly.
    if ([502, 503, 504].includes(error.status)) {
      return new ApiError('SERVICE_UNAVAILABLE', error.status);
    }
    return new ApiError(error.status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_FAILED', error.status);
  }
  return new ApiError('INTERNAL_ERROR', 0);
}
