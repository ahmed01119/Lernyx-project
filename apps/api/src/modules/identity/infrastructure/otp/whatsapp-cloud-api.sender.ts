import type { OtpMessage, OtpSender } from '../../application/otp-sender.port.js';

export interface WhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  /** Name of the approved AUTHENTICATION template (copy-code button), in Arabic and English. */
  templateName: string;
  graphVersion: string;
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

  async send(message: OtpMessage): Promise<void> {
    const url = `https://graph.facebook.com/${this.config.graphVersion}/${this.config.phoneNumberId}/messages`;
    const response = await this.fetchFn(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        // Cloud API expects the number without "+".
        to: message.destination.replace(/^\+/, ''),
        type: 'template',
        template: {
          name: this.config.templateName,
          language: { code: message.locale },
          components: [
            { type: 'body', parameters: [{ type: 'text', text: message.code }] },
            {
              type: 'button',
              sub_type: 'url',
              index: '0',
              parameters: [{ type: 'text', text: message.code }],
            },
          ],
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      // Meta's error body names the problem (expired token, template not approved, …); never the code.
      throw new Error(`WhatsApp Cloud API ${response.status}: ${await response.text()}`);
    }
  }
}
