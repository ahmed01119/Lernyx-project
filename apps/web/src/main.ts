import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { startErrorReporting } from './app/core/observability/sentry';

startErrorReporting(window.__LX_CONFIG__)
  .catch(() => [])
  .then((reporting) =>
    bootstrapApplication(App, { ...appConfig, providers: [...appConfig.providers, ...reporting] }),
  )
  .catch((err) => console.error(err));
