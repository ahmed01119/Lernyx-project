import { InjectionToken } from '@angular/core';
import type { RuntimeConfig } from './observability/sentry';

/** Who answers for Lernova, named in the terms and the privacy policy (D125). */
export interface Operator {
  name: string;
  address: string;
  email: string;
}

/** All three or nothing: without them the two pages are not published, and nothing links to them. */
export function operatorFrom(settings: {
  operatorName?: string;
  operatorAddress?: string;
  supportEmail?: string;
}): Operator | null {
  const { operatorName: name, operatorAddress: address, supportEmail: email } = settings;
  return name && address && email ? { name, address, email } : null;
}

/**
 * `OPERATOR_NAME`, `OPERATOR_ADDRESS` and `SUPPORT_EMAIL` on the web server. The browser reads them
 * from the runtime config, and `app.config.server.ts` gives them to server pages.
 */
export const OPERATOR = new InjectionToken<Operator | null>('OPERATOR', {
  factory: () =>
    operatorFrom((globalThis as { __LX_CONFIG__?: RuntimeConfig }).__LX_CONFIG__ ?? {}),
});
