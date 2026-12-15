import type { ErrorCode } from '@edu/shared';

export interface FieldError {
  field: string;
  code: string;
}

/**
 * An expected failure with a stable code (section 9.3). Thrown from any layer;
 * `ProblemDetailsFilter` turns it into an `application/problem+json` response.
 */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly status: number,
    readonly options: {
      title?: string;
      errors?: FieldError[];
      /** Extra fields added to the response body, e.g. `{ devices: [...] }`. */
      extensions?: Record<string, unknown>;
      /** Seconds, sent as the `Retry-After` header (rate limits). */
      retryAfter?: number;
    } = {},
  ) {
    super(options.title ?? code);
    this.name = 'AppError';
  }
}
