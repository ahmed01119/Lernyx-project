import type { INestApplication } from '@nestjs/common';
import { requestContextMiddleware } from './common/request-context/request-context.js';

// Base path for every endpoint (section 9.1). Kept in one place so tests and main.ts configure the app identically.
export const API_PREFIX = 'api/v1';

export function configureApp(app: INestApplication): INestApplication {
  // First middleware: everything after it (guards, handlers, database calls) sees the request context.
  app.use(requestContextMiddleware);
  app.setGlobalPrefix(API_PREFIX);
  app.enableShutdownHooks();
  return app;
}
