import { mergeApplicationConfig, type ApplicationConfig } from '@angular/core';
import { provideServerRendering, withRoutes } from '@angular/ssr';
import { appConfig } from './app.config';
import { SERVER_API_ORIGIN } from './core/api/api.interceptor';
import { SUPPORT_EMAIL } from './core/support-email';
import { serverRoutes } from './app.routes.server';

const serverConfig: ApplicationConfig = {
  providers: [
    provideServerRendering(withRoutes(serverRoutes)),
    {
      provide: SERVER_API_ORIGIN,
      useFactory: () =>
        (process.env['API_INTERNAL_URL'] ?? 'http://localhost:3000').replace(/\/$/, ''),
    },
    { provide: SUPPORT_EMAIL, useFactory: () => process.env['SUPPORT_EMAIL'] || null },
  ],
};

export const config = mergeApplicationConfig(appConfig, serverConfig);
