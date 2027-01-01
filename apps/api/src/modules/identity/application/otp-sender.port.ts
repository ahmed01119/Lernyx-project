// Port for delivering one-time codes. Adapters: console (development), WhatsApp Cloud API, Resend email.

export interface OtpMessage {
  channel: 'WHATSAPP' | 'EMAIL';
  /** E.164 phone or email address. */
  destination: string;
  code: string;
  locale: 'ar' | 'en';
  /**
   * The teacher's platform the code was asked on (M2.5b), named in the email instead of Lernova.
   * WhatsApp authentication templates take no added text, so they stay as they are.
   */
  brand?: string;
}

export interface OtpSender {
  send(message: OtpMessage): Promise<void>;
}

export const OTP_SENDER = Symbol('OTP_SENDER');
