import type { Env } from '../../../../config/env.js';
import type { OtpMessage, OtpSender } from '../../application/otp-sender.port.js';
import { ConsoleOtpSender } from './console-otp.sender.js';
import { ResendEmailSender } from './resend-email.sender.js';
import { WhatsAppCloudApiSender } from './whatsapp-cloud-api.sender.js';

/** Picks the adapter for each channel from configuration (env validation guarantees the credentials). */
export class RoutingOtpSender implements OtpSender {
  constructor(
    private readonly whatsapp: OtpSender,
    private readonly email: OtpSender,
  ) {}

  static fromEnv(env: Env): RoutingOtpSender {
    const whatsapp =
      env.OTP_WHATSAPP_MODE === 'cloud_api'
        ? new WhatsAppCloudApiSender({
            accessToken: env.WHATSAPP_ACCESS_TOKEN!,
            phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID!,
            templateName: env.WHATSAPP_OTP_TEMPLATE,
            graphVersion: env.WHATSAPP_GRAPH_VERSION,
          })
        : new ConsoleOtpSender();
    const email =
      env.OTP_EMAIL_MODE === 'resend'
        ? new ResendEmailSender({ apiKey: env.RESEND_API_KEY!, from: env.EMAIL_FROM! })
        : new ConsoleOtpSender();
    return new RoutingOtpSender(whatsapp, email);
  }

  send(message: OtpMessage): Promise<void> {
    return (message.channel === 'WHATSAPP' ? this.whatsapp : this.email).send(message);
  }
}
