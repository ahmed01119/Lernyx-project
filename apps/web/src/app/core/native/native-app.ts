import { InjectionToken } from '@angular/core';
import type { AppPlatform } from '@edu/shared';

/**
 * The phone around the pages when they run inside the Lernova app (M11, D124). The website has
 * none: pages ask for `NATIVE_APP` and leave out what the app does not do, such as buying.
 * Provided by main.app.ts; Capacitor itself is imported only there, so it is not in the website.
 */
export interface NativeApp {
  readonly platform: AppPlatform;
  /** Of the installed app, e.g. `1.0.0`. */
  readonly version: string;
  /** The API's address: pages inside the app have none of their own. */
  readonly apiOrigin: string;
  /** This phone in the account's list of devices. */
  readonly device: { id: string; label: string };
  /** The refresh token, in the phone's secure storage. */
  readToken(): Promise<string | null>;
  saveToken(token: string | null): Promise<void>;
  /** Opens an address outside the app: the browser, or the app that owns it. */
  openOutside(url: string): Promise<void>;
}

export const NATIVE_APP = new InjectionToken<NativeApp | null>('NATIVE_APP', {
  factory: () => null,
});
