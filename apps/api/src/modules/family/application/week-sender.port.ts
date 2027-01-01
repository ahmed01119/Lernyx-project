// Port for the weekly summary on WhatsApp (M6.3). Adapters: console (development), Cloud API.

export interface WeekMessage {
  /** E.164 phone, confirmed by a code. */
  to: string;
  locale: 'ar' | 'en';
  /** The template's values, from `weekMessage`. */
  values: string[];
  /** Path of the week's page after `/family/`, for the template's button. */
  page: string;
}

export interface WeekSender {
  /** False while no template is set: parents are not offered what cannot be sent. */
  readonly ready: boolean;
  send(message: WeekMessage): Promise<void>;
}

export const WEEK_SENDER = Symbol('WEEK_SENDER');
