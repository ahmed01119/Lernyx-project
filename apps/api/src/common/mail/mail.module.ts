import { Global, Module } from '@nestjs/common';
import { ENV } from '../../config/config.module.js';
import type { Env } from '../../config/env.js';
import { ConsoleMailSender, MAIL_SENDER, ResendMailSender } from './mail-sender.js';

@Global()
@Module({
  providers: [
    {
      provide: MAIL_SENDER,
      inject: [ENV],
      useFactory: (env: Env) =>
        env.OTP_EMAIL_MODE === 'resend'
          ? new ResendMailSender({ apiKey: env.RESEND_API_KEY!, from: env.EMAIL_FROM! })
          : new ConsoleMailSender(),
    },
  ],
  exports: [MAIL_SENDER],
})
export class MailModule {}
