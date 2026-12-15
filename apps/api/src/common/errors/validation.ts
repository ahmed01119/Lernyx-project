import {
  HttpStatus,
  StandardSchemaValidationPipe,
  type StandardSchemaValidationPipeOptions,
} from '@nestjs/common';
import { AppError, type FieldError } from './app-error.js';

type Issues = Parameters<NonNullable<StandardSchemaValidationPipeOptions['exceptionFactory']>>[0];

// Shared schemas use field error codes (e.g. PASSWORD_TOO_SHORT) as their messages.
const FIELD_CODE = /^[A-Z][A-Z_]*$/;

export function toFieldErrors(issues: Issues): FieldError[] {
  return issues.map((issue) => ({
    field: (issue.path ?? [])
      .map((segment) => (typeof segment === 'object' ? segment.key : segment))
      .join('.'),
    code: FIELD_CODE.test(issue.message) ? issue.message : 'INVALID',
  }));
}

/** Validates every `@Body({ schema })`, `@Query({ schema })`, … and reports field error codes. */
export function createValidationPipe(): StandardSchemaValidationPipe {
  return new StandardSchemaValidationPipe({
    exceptionFactory: (issues) =>
      new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, { errors: toFieldErrors(issues) }),
  });
}
