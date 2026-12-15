import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { createValidationPipe } from './common/errors/validation.js';
import { ProblemDetailsFilter } from './common/errors/problem-details.filter.js';
import { requestContextMiddleware } from './common/request-context/request-context.js';

// Base path for every endpoint (section 9.1). Kept in one place so tests and main.ts configure the app identically.
export const API_PREFIX = 'api/v1';

export function configureApp(app: INestApplication): INestApplication {
  // First middleware: everything after it (guards, handlers, database calls) sees the request context.
  app.use(requestContextMiddleware);
  app.use(cookieParser());
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();
  return app;
}
