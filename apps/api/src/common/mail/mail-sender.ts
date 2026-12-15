import { Logger } from '@nestjs/common';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Port for transactional email (invitations, receipts, account notices; P-2). */
export interface MailSender {
  send(message: MailMessage): Promise<void>;
}

export const MAIL_SENDER = Symbol('MAIL_SENDER');

/** Development stand-in: prints the email to the API log (refused in production by config). */
export class ConsoleMailSender implements MailSender {
  private readonly logger = new Logger('DevMail');

  send(message: MailMessage): Promise<void> {
    this.logger.warn(`Email to ${message.to}: ${message.subject}\n${message.text}`);
    return Promise.resolve();
  }
}

/** Resend's HTTP API (same account as email OTP). */
export class ResendMailSender implements MailSender {
  constructor(
    private readonly config: { apiKey: string; from: string },
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(message: MailMessage): Promise<void> {
    const response = await this.fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.config.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Resend ${response.status}: ${await response.text()}`);
  }
}
