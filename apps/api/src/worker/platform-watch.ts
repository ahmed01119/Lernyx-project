import { Inject, Injectable } from '@nestjs/common';
import { ENV } from '../config/config.module.js';
import type { Env } from '../config/env.js';
import { DatabaseService } from '../database/database.service.js';
import { RedisService } from '../redis/redis.service.js';
import { WORKER_ALIVE } from '../modules/health/worker-alive.js';
import { AuditLogReader } from '../modules/admin/infrastructure/audit-log.reader.js';
import { WrongCodes } from '../modules/commerce/infrastructure/wrong-codes.js';
import { FileScanRepository } from '../modules/content/infrastructure/file-scan.repository.js';
import { Alerts, type Problem } from './alerts.js';
import { JobLog } from './job-log.js';

const MINUTE = 60_000;
const ALIVE_SECONDS = 600;
/** Scans take seconds; the scanner also reads its new lists once a day for a minute or so. */
const SCAN_LATE = 20 * MINUTE;
const ADMIN = { platformAdmin: true };

const cairoHour = (at: Date) =>
  Number(
    at.toLocaleString('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', hourCycle: 'h23' }),
  );
/** Between 1 and 6 in the morning in Cairo. */
export const atNight = (at: Date) => cairoHour(at) >= 1 && cairoHour(at) < 6;

/**
 * Watches over the platform every minute (M12.5, D126) and emails Lernova's team about a job that
 * did not run, files that wait for the malware scanner, many wrong codes at once, and an admin who
 * signed in at night. It also says that the worker is alive: an outside service asks the API for
 * that (`/health/worker`), since a worker that is down can tell nobody.
 */
@Injectable()
export class PlatformWatch {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly jobs: JobLog,
    private readonly scans: FileScanRepository,
    private readonly codes: WrongCodes,
    private readonly audit: AuditLogReader,
    private readonly alerts: Alerts,
  ) {}

  /** `jobs`: each one's name, and how long after its last run it is late. Returns emails sent. */
  async run(jobs: Map<string, number>, now = new Date()): Promise<number> {
    await this.redis.client.set(WORKER_ALIVE, '1', 'EX', ALIVE_SECONDS);
    if (!this.env.ALERT_EMAIL) return 0;
    const found = await Promise.allSettled([
      this.lateJobs(jobs, now),
      this.waitingFiles(now),
      this.wrongCodes(),
      this.nightAdmins(now),
    ]);
    const problems = found.flatMap((part) => (part.status === 'fulfilled' ? part.value : []));
    const sent = await this.alerts.tell('المنصة تحتاج إلى مراجعة', problems);
    // What one part could not find out does not silence the others.
    const broken = found.find((part) => part.status === 'rejected');
    if (broken) throw broken.reason;
    return sent;
  }

  private async lateJobs(jobs: Map<string, number>, now: Date): Promise<Problem[]> {
    return (await this.jobs.late(jobs, now)).map((name) => ({
      key: `job:${name}`,
      text: `مهمة لم تكتمل في موعدها: ${name}. السبب في السجل: docker compose logs worker`,
    }));
  }

  private async waitingFiles(now: Date): Promise<Problem[]> {
    if (!this.env.CLAMAV_HOST) return [];
    const before = new Date(now.getTime() - SCAN_LATE);
    const late = await this.database.transaction(
      (tx) => this.scans.waitingSince(tx, before),
      ADMIN,
    );
    if (late === 0) return [];
    return [
      {
        key: 'scans',
        text: `ملفات تنتظر فحص الفيروسات منذ أكثر من 20 دقيقة ولا يفتحها إلا من أرسلها: ${late}. قد يكون الفاحص متوقفًا: docker compose logs clamav`,
      },
    ];
  }

  private async wrongCodes(): Promise<Problem[]> {
    const burst = await this.codes.burst();
    if (!burst) return [];
    const where = burst.oneAddress ? 'من اتصال إنترنت واحد' : 'على المنصة كلها';
    return [
      {
        key: 'wrong-codes',
        text: `محاولات كثيرة بأكواد غير صحيحة خلال ساعة ${where}: ${burst.count} أو أكثر. ربما يحاول أحد تخمين الأكواد.`,
      },
    ];
  }

  private async nightAdmins(now: Date): Promise<Problem[]> {
    const since = new Date(now.getTime() - 24 * 60 * MINUTE);
    const signIns = await this.database.transaction(
      (tx) => this.audit.since(tx, 'admin.mfa.verify', since),
      ADMIN,
    );
    return signIns
      .filter(({ occurredAt }) => atNight(occurredAt))
      .map(({ id, occurredAt }) => ({
        key: `night-admin:${id}`,
        once: true,
        text: `دخل أحد مديري المنصة إلى لوحة الإدارة ليلًا: ${occurredAt.toLocaleString('ar-EG', { timeZone: 'Africa/Cairo' })}. إن لم يكن من الفريق فأوقف حسابه فورًا.`,
      }));
  }
}
