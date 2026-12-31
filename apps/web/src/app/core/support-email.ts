import { InjectionToken } from '@angular/core';
import type { RuntimeConfig } from './observability/sentry';

/**
 * Where people write to Lernova (`SUPPORT_EMAIL` on the web server); null until it is set. The
 * browser reads it from the runtime config, and `app.config.server.ts` gives it to server pages.
 */
export const SUPPORT_EMAIL = new InjectionToken<string | null>('SUPPORT_EMAIL', {
  factory: () => {
    const config = (globalThis as { __LX_CONFIG__?: RuntimeConfig }).__LX_CONFIG__;
    return config?.supportEmail ?? null;
  },
});
