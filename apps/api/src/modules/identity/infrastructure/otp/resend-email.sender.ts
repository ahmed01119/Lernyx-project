import type { OtpMessage, OtpSender } from '../../application/otp-sender.port.js';

export interface ResendConfig {
  apiKey: string;
  /** e.g. "Lernova <no-reply@lernova.app>" (domain verified in Resend). */
  from: string;
}

const TEXT = {
  ar: {
    subject: (code: string, brand?: string) =>
      brand ? `${code} هو كود الدخول لمنصة ${brand}` : `${code} هو كود التحقق في Lernova`,
    body: (code: string) =>
      `كود التحقق الخاص بك هو ${code}\nالكود صالح لمدة 5 دقائق. لا تشاركه مع أي شخص.`,
  },
  en: {
    subject: (code: string, brand?: string) =>
      brand
        ? `${code} is your sign-in code for ${brand}`
        : `${code} is your Lernova verification code`,
    body: (code: string) =>
      `Your verification code is ${code}\nIt expires in 5 minutes. Do not share it with anyone.`,
  },
} as const;

/** Sends the code by email through Resend's HTTP API (AU1). Plain text: fast and spam-filter friendly. */
export class ResendEmailSender implements OtpSender {
  constructor(
    private readonly config: ResendConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(message: OtpMessage): Promise<void> {
    const text = TEXT[message.locale];
    const response = await this.fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.config.from,
        to: [message.destination],
        subject: text.subject(message.code, message.brand),
        text: text.body(message.code),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(`Resend ${response.status}: ${await response.text()}`);
    }
  }
}
