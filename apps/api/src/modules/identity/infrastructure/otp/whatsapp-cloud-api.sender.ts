import {
  sendWhatsAppTemplate,
  type WhatsAppAccount,
} from '../../../../common/whatsapp/cloud-api.js';
import type { OtpMessage, OtpSender } from '../../application/otp-sender.port.js';

export interface WhatsAppConfig extends WhatsAppAccount {
  /** Name of the approved AUTHENTICATION template (copy-code button), in Arabic and English. */
  templateName: string;
}

/**
 * Sends the code with Meta's WhatsApp Cloud API as an authentication template message (D21).
 * The template body and its copy-code button both take the code as their single parameter.
 */
export class WhatsAppCloudApiSender implements OtpSender {
  constructor(
    private readonly config: WhatsAppConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  send(message: OtpMessage): Promise<void> {
    return sendWhatsAppTemplate(
      this.config,
      {
        to: message.destination,
        template: this.config.templateName,
        locale: message.locale,
        body: [message.code],
        button: message.code,
      },
      this.fetchFn,
    );
  }
}
