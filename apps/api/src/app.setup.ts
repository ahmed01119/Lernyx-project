import type { INestApplication } from '@nestjs/common';
import { APP_ORIGINS } from '@edu/shared';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { appClientMiddleware } from './common/app-client/app-client.js';
import { createValidationPipe } from './common/errors/validation.js';
import { ProblemDetailsFilter } from './common/errors/problem-details.filter.js';
import { requestContextMiddleware } from './common/request-context/request-context.js';
import { ENV } from './config/config.module.js';
import type { Env } from './config/env.js';

// Base path for every endpoint (section 9.1). Kept in one place so tests and main.ts configure the app identically.
export const API_PREFIX = 'api/v1';

/**
 * An answer of the API is data, never a page (M12.1): if a browser opens one, nothing in it loads or
 * runs, and no other site can frame it. The routes that send files set a policy of their own.
 */
function answerHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  next();
}

export function configureApp(app: INestApplication): INestApplication {
  // The phone app's pages live at an address of their own (D124). It signs in with tokens, so no
  // cookies are allowed across: a page elsewhere gains nothing from a browser's web session.
  app.enableCors({
    origin: [...APP_ORIGINS],
    credentials: false,
    exposedHeaders: [
      'accept-ranges',
      'content-length',
      'content-range',
      'retry-after',
      'x-request-id',
    ],
    maxAge: 7200,
  });
  // First middleware: everything after it (guards, handlers, database calls) sees the request context.
  app.use(requestContextMiddleware);
  app.use(appClientMiddleware(app.get<Env>(ENV, { strict: false })));
  app.use(answerHeaders);
  app.use(cookieParser());
  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.enableShutdownHooks();
  return app;
}
