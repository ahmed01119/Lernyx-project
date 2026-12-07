import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { ENV } from './config/config.module.js';
import { loadLocalEnvFile, type Env } from './config/env.js';

async function bootstrap() {
  loadLocalEnvFile();
  const app = configureApp(await NestFactory.create(AppModule));
  await app.listen(app.get<Env>(ENV).PORT);
}
await bootstrap();
