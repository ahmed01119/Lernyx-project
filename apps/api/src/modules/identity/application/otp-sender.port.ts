// Port for delivering one-time codes. Adapters: console (development), WhatsApp Cloud API, Resend email.

export interface OtpMessage {
  channel: 'WHATSAPP' | 'EMAIL';
  /** E.164 phone or email address. */
  destination: string;
  code: string;
  locale: 'ar' | 'en';
}

export interface OtpSender {
  send(message: OtpMessage): Promise<void>;
}

export const OTP_SENDER = Symbol('OTP_SENDER');
