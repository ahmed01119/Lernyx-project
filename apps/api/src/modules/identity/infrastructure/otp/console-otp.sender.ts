import { Logger } from '@nestjs/common';
import type { OtpMessage, OtpSender } from '../../application/otp-sender.port.js';

/**
 * Development only: prints the code to the API log instead of sending it.
 * Refused in production by config validation (codes must never reach production logs, 14.2).
 */
export class ConsoleOtpSender implements OtpSender {
  private readonly logger = new Logger('DevOtp');

  send(message: OtpMessage): Promise<void> {
    this.logger.warn(`OTP for ${message.destination} via ${message.channel}: ${message.code}`);
    return Promise.resolve();
  }
}
