import type { PushText } from '@edu/shared';

export interface PushMessage extends PushText {
  /** Of the phone: its Firebase installation id. */
  installationId: string;
  /** Of the notification: opening it asks the API where it goes. */
  notificationId: string;
  /** How long it is worth delivering to a phone that is off. */
  ttlSeconds: number;
}

/**
 * `GONE`: the app was removed from the phone. `RETRY`: Firebase is busy or cannot be reached.
 * `REFUSED`: it will not take this one, whatever we do.
 */
export type PushResult = 'SENT' | 'GONE' | 'RETRY' | 'REFUSED';

export const PUSH_SENDER = Symbol('PUSH_SENDER');

export interface PushSender {
  /** False: notifications on the phone are not set up. */
  readonly ready: boolean;
  /** Never throws. */
  send(message: PushMessage): Promise<PushResult>;
}
