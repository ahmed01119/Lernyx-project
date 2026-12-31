import { InjectionToken } from '@angular/core';
import type { AppPlatform } from '@edu/shared';

/**
 * The phone around the pages when they run inside the Lernova app (M11, D124). The website has
 * none: pages ask for `NATIVE_APP` and leave out what the app does not do, such as buying.
 * Provided by main.app.ts; Capacitor itself is imported only there, so it is not in the website.
 */
export interface NativeApp {
  /** Notifications on the phone (M11.3); null when the app was built without Firebase. */
  readonly push: PhonePush | null;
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
  /**
   * `secret`: not in screenshots, recordings or the list of recent apps. Android only: an iPhone
   * has no such thing, and the watermark (D10) is the answer there. `awake`: it does not go dark.
   */
  setScreen(ask: PhoneScreen): Promise<void>;
  /** Whether the phone lets the app use its camera. */
  cameraAllowed(): Promise<boolean>;
  /** Opens an address outside the app: the browser, or the app that owns it. */
  openOutside(url: string): Promise<void>;
}

export interface PhoneScreen {
  secret: boolean;
  awake: boolean;
}

/** The phone's own notifications, through Firebase. */
export interface PhonePush {
  /** `none`: the phone cannot take them, e.g. an Android without Google's services. */
  permission(): Promise<'granted' | 'denied' | 'prompt' | 'none'>;
  /** Shows the phone's question. False when the person refuses. */
  ask(): Promise<boolean>;
  /** Firebase's id of this installation, with the notifications' name in the phone's settings. */
  register(name: string): Promise<string>;
  /** Turned off in the app itself; kept on the phone. */
  turnedOff(): Promise<boolean>;
  setTurnedOff(off: boolean): Promise<void>;
  /** A notification pressed, also one that started the app: its id in the bell. */
  onOpened(then: (notificationId: string | null) => void): void;
  /** One that came while the app is open, which the phone does not show. */
  onReceived(then: () => void): void;
  /** Takes ours off the phone's list. */
  clear(): Promise<void>;
}

export const NATIVE_APP = new InjectionToken<NativeApp | null>('NATIVE_APP', {
  factory: () => null,
});
