import type { INestApplication } from '@nestjs/common';

// Base path for every endpoint (section 9.1). Kept in one place so tests and main.ts configure the app identically.
export const API_PREFIX = 'api/v1';

export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix(API_PREFIX);
  app.enableShutdownHooks();
  return app;
}
