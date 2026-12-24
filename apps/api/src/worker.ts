import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { loadLocalEnvFile, parseEnv } from './config/env.js';
import { initSentry } from './observability/sentry.js';
import { WorkerModule } from './worker/worker.module.js';

/** The worker process (D46): `node dist/worker`. No HTTP; it runs the clock jobs. */
async function bootstrap() {
  loadLocalEnvFile();
  const env = parseEnv(process.env);
  initSentry(env);
  const app = await NestFactory.createApplicationContext(WorkerModule, {
    logger: new ConsoleLogger({ json: env.LOG_FORMAT === 'json' }),
  });
  app.enableShutdownHooks();
}
await bootstrap();
