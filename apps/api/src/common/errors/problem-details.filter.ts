import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ErrorCode, ProblemDetails } from '@edu/shared';
import type { Response } from 'express';
import { requestContext } from '../request-context/request-context.js';
import { reportError } from '../../observability/sentry.js';
import { AppError } from './app-error.js';

const ERROR_TYPE_BASE = 'https://docs.lernova.app/errors/';

const STATUS_CODES: Partial<Record<number, ErrorCode>> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_FAILED',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHENTICATED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.TOO_MANY_REQUESTS]: 'RATE_LIMITED',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
};

function toTitle(code: string): string {
  const words = code.toLowerCase().split('_');
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ');
}

/** Every error leaves the API as RFC 9457 Problem Details with a stable `code` and the request id. */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const traceId = requestContext.get()?.requestId;
    let body: ProblemDetails;

    if (exception instanceof AppError) {
      const { title, errors, extensions, retryAfter } = exception.options;
      if (retryAfter !== undefined) res.setHeader('Retry-After', String(retryAfter));
      body = {
        ...extensions,
        type: ERROR_TYPE_BASE + exception.code.toLowerCase().replaceAll('_', '-'),
        title: title ?? toTitle(exception.code),
        status: exception.status,
        code: exception.code,
        traceId,
        ...(errors?.length ? { errors } : {}),
      };
    } else if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const code = STATUS_CODES[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_FAILED');
      // 503 is an expected state (readiness); other 5xx are bugs worth a report.
      if (status >= 500 && status !== 503) reportError(exception, traceId);
      body = {
        type: ERROR_TYPE_BASE + code.toLowerCase().replaceAll('_', '-'),
        title: toTitle(code),
        status,
        code,
        traceId,
      };
    } else {
      // Unexpected: log it with the request id; never leak internals to the client.
      this.logger.error(exception instanceof Error ? exception.stack : String(exception), {
        traceId,
      });
      reportError(exception, traceId);
      body = {
        type: ERROR_TYPE_BASE + 'internal-error',
        title: 'Internal error',
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        code: 'INTERNAL_ERROR',
        traceId,
      };
    }

    res.status(body.status).type('application/problem+json').json(body);
  }
}
