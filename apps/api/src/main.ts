import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Express } from 'express';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { loadLocalEnvFile, parseEnv } from './config/env.js';
import { initSentry } from './observability/sentry.js';

async function bootstrap() {
  loadLocalEnvFile();
  const env = parseEnv(process.env);
  initSentry(env);
  const app = configureApp(
    await NestFactory.create(AppModule, {
      logger: new ConsoleLogger({ json: env.LOG_FORMAT === 'json' }),
    }),
  );
  // Behind Caddy/Cloudflare the client IP comes from X-Forwarded-For, one entry per proxy hop.
  if (env.TRUST_PROXY > 0) {
    (app.getHttpAdapter().getInstance() as Express).set('trust proxy', env.TRUST_PROXY);
  }
  await app.listen(env.PORT);
}
await bootstrap();
