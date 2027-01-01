import { Inject, Injectable, Logger } from '@nestjs/common';
import { MAIL_SENDER, type MailSender } from '../common/mail/mail-sender.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { RedisService } from '../redis/redis.service.js';

const REMIND_SECONDS = 20 * 3600;

export interface Problem {
  /** Names the problem: one that lasts is told once a day. */
  key: string;
  /** Arabic, for Lernova's team. Never a student's name, number or address. */
  text: string;
  /** For something that happened once, so it is not told again the next day. */
  once?: boolean;
}

/** Emails Lernova's team about what needs a person (M12.2, M12.5, D126). */
@Injectable()
export class Alerts {
  private readonly logger = new Logger(Alerts.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    private readonly redis: RedisService,
  ) {}

  /** One email with the problems not told yet. Returns how many emails were sent. */
  async tell(subject: string, problems: Problem[], more: string[] = []): Promise<number> {
    const to = this.env.ALERT_EMAIL;
    if (!to) return 0;
    const fresh: Problem[] = [];
    for (const problem of problems) {
      const seconds = problem.once ? 3 * REMIND_SECONDS : REMIND_SECONDS;
      if (await this.redis.client.set(told(problem), '1', 'EX', seconds, 'NX')) fresh.push(problem);
    }
    if (fresh.length === 0) return 0;
    for (const problem of fresh) this.logger.error(`Told ${problem.key}`);
    try {
      await this.mail.send({
        to,
        subject,
        text: [...fresh.map(({ text }) => text), ...more, `المنصة: ${this.env.APP_URL}`].join('\n'),
      });
    } catch (error) {
      // Not told after all: again on the next run.
      await this.redis.client.del(...fresh.map(told));
      throw error;
    }
    return 1;
  }
}

const told = ({ key }: Problem) => `alert:${key}`;
