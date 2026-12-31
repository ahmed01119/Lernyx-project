import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { MAIL_SENDER, type MailSender } from '../common/mail/mail-sender.js';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { RedisService } from '../redis/redis.service.js';

const HOUR = 3_600_000;
/** A copy a night, and two hours for it to finish. */
const COPY_MAX_AGE = 26 * HOUR;
/** A trial restore every 30 days, and a few days to notice and mend one that failed. */
const DRILL_MAX_AGE = 33 * 24 * HOUR;
const REMIND_SECONDS = 20 * 3600;

/** When each thing last happened; null when it never did. Written by infra/backup/backup.sh. */
export interface BackupState {
  copy: Date | null;
  drill: Date | null;
  failed: { copy: Date | null; closures: Date | null; drill: Date | null };
}

export type BackupProblem =
  'NO_COPY' | 'COPY_FAILED' | 'CLOSURES_FAILED' | 'DRILL_FAILED' | 'NO_DRILL';

export function backupProblems(state: BackupState, now: Date): BackupProblem[] {
  const older = (at: Date | null, age: number) => !at || now.getTime() - at.getTime() > age;
  const problems: BackupProblem[] = [];
  // Told at once when a copy fails, not a day later when it is missed.
  if (state.failed.copy) problems.push('COPY_FAILED');
  else if (older(state.copy, COPY_MAX_AGE)) problems.push('NO_COPY');
  if (state.failed.closures) problems.push('CLOSURES_FAILED');
  if (state.failed.drill) problems.push('DRILL_FAILED');
  else if (state.copy && older(state.drill, DRILL_MAX_AGE)) problems.push('NO_DRILL');
  return problems;
}

const WORDS: Record<BackupProblem, string> = {
  NO_COPY: 'لا توجد نسخة احتياطية من آخر 26 ساعة. ربما توقفت خدمة النسخ.',
  COPY_FAILED: 'فشلت النسخة الاحتياطية. تُعاد المحاولة كل ساعة.',
  CLOSURES_FAILED: 'لم تُحفظ قائمة الحسابات المغلقة خارج السيرفر.',
  DRILL_FAILED: 'فشلت تجربة الاسترجاع: قد لا تكون النسخة صالحة.',
  NO_DRILL: 'لم تُجرَّب النسخة الاحتياطية منذ أكثر من شهر.',
};

/**
 * Tells Lernova when the nightly backup was not made (M12.2, D126). It runs here and not beside the
 * backup, so that a backup service that is down is noticed too. One email a day for each problem.
 */
@Injectable()
export class BackupWatch {
  private readonly logger = new Logger(BackupWatch.name);
  private readonly startedAt = Date.now();

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    private readonly redis: RedisService,
  ) {}

  /** Returns how many emails were sent. */
  async run(now = new Date()): Promise<number> {
    const { ALERT_EMAIL: to, BACKUP_STATE_DIR: dir } = this.env;
    if (!to || !dir) return 0;
    const state = await this.read(dir);
    // A new server makes its first copy as it starts.
    if (!state.copy && !state.failed.copy && now.getTime() - this.startedAt < HOUR / 2) return 0;

    const fresh: BackupProblem[] = [];
    for (const problem of backupProblems(state, now)) {
      this.logger.error(`Backup: ${problem}`);
      const first = await this.redis.client.set(key(problem), '1', 'EX', REMIND_SECONDS, 'NX');
      if (first) fresh.push(problem);
    }
    if (fresh.length === 0) return 0;
    try {
      const last = state.copy
        ? state.copy.toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' })
        : 'لا توجد';
      await this.mail.send({
        to,
        subject: 'النسخ الاحتياطي يحتاج إلى مراجعة',
        text: [
          ...fresh.map((problem) => WORDS[problem]),
          `آخر نسخة ناجحة: ${last}`,
          `المنصة: ${this.env.APP_URL}`,
          'السبب في سجل الخدمة: docker compose logs backup',
        ].join('\n'),
      });
    } catch (error) {
      // Not told after all: again in an hour.
      await this.redis.client.del(...fresh.map(key));
      throw error;
    }
    return 1;
  }

  private async read(dir: string): Promise<BackupState> {
    const at = async (name: string) => {
      const text = await readFile(join(dir, name), 'utf8').catch(() => '');
      const seconds = Number(text.trim());
      return seconds > 0 ? new Date(seconds * 1000) : null;
    };
    return {
      copy: await at('last-copy'),
      drill: await at('last-drill'),
      failed: {
        copy: await at('failed-copy'),
        closures: await at('failed-closures'),
        drill: await at('failed-drill'),
      },
    };
  }
}

const key = (problem: BackupProblem) => `backup-watch:${problem}`;
