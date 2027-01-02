import { Logger } from '@nestjs/common';
import { sendWhatsAppTemplate, type WhatsAppAccount } from '../../../common/whatsapp/cloud-api.js';
import type { Env } from '../../../config/env.js';
import type { WeekMessage, WeekSender } from '../application/week-sender.port.js';

/** Development stand-in: prints the message to the log (refused in production by config). */
export class ConsoleWeekSender implements WeekSender {
  readonly ready = true;
  private readonly logger = new Logger('DevWhatsApp');

  send(message: WeekMessage): Promise<void> {
    this.logger.warn(
      `Week to ${message.to} (${message.locale}): ${message.values.join(' | ')} -> /family/${message.page}`,
    );
    return Promise.resolve();
  }
}

/** Sends the approved UTILITY template with its seven values and the button to the week's page. */
export class WhatsAppWeekSender implements WeekSender {
  constructor(
    private readonly account: WhatsAppAccount,
    private readonly template: string | undefined,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  get ready(): boolean {
    return !!this.template;
  }

  async send(message: WeekMessage): Promise<void> {
    if (!this.template) throw new Error('WHATSAPP_WEEK_TEMPLATE is not set');
    await sendWhatsAppTemplate(
      this.account,
      {
        to: message.to,
        template: this.template,
        locale: message.locale,
        body: message.values,
        button: message.page,
      },
      this.fetchFn,
    );
  }
}

export function weekSenderFromEnv(env: Env): WeekSender {
  return env.OTP_WHATSAPP_MODE === 'cloud_api'
    ? new WhatsAppWeekSender(
        {
          accessToken: env.WHATSAPP_ACCESS_TOKEN!,
          phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID!,
          graphVersion: env.WHATSAPP_GRAPH_VERSION,
        },
        env.WHATSAPP_WEEK_TEMPLATE,
      )
    : new ConsoleWeekSender();
}
