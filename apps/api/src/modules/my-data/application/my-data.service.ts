import { HttpStatus, Injectable } from '@nestjs/common';
import type { MyDataLink } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService } from '../../../database/database.service.js';
import { type RateLimit, RateLimiter } from '../../../redis/rate-limiter.js';
import { RedisService } from '../../../redis/redis.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AuthService } from '../../identity/application/auth.service.js';
import { randomToken, sha256 } from '../../identity/infrastructure/secrets.js';
import { dataFile } from '../domain/data-file.js';
import { MyDataRepository } from '../infrastructure/my-data.repository.js';

const LINK_SECONDS = 5 * 60;
const ONCE_A_DAY: RateLimit = {
  name: 'my-data',
  limit: 1,
  windowSeconds: 24 * 3600,
  code: 'ACCOUNT_DATA_ONCE_A_DAY',
};
/** A phone's downloader asks for the same file more than once. */
const OPENS: RateLimit = { name: 'my-data-open', limit: 5, windowSeconds: LINK_SECONDS };

const key = (token: string) => `my-data:${sha256(token)}`;

/**
 * "Download my data" (M12.5, D126, 14.3): after the password, once a day, a link that works for
 * five minutes. A link and not the file itself, so the phone app can hand it to the phone's own
 * browser, which is not signed in.
 */
@Injectable()
export class MyDataService {
  constructor(
    private readonly database: DatabaseService,
    private readonly auth: AuthService,
    private readonly repo: MyDataRepository,
    private readonly redis: RedisService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditLogWriter,
  ) {}

  async link(userId: string, password: string): Promise<MyDataLink> {
    await this.auth.confirmPassword(userId, password);
    await this.limiter.hit(ONCE_A_DAY, userId);
    await this.database.transaction((tx) =>
      this.audit.record(tx, {
        action: 'user.download',
        entityType: 'user',
        entityId: userId,
        actorUserId: userId,
      }),
    );
    const token = randomToken();
    await this.redis.client.set(key(token), userId, 'EX', LINK_SECONDS);
    return {
      url: `/api/v1/me/data/${token}`,
      expiresAt: new Date(Date.now() + LINK_SECONDS * 1000).toISOString(),
    };
  }

  async file(token: string, now = new Date()): Promise<{ name: string; html: string }> {
    const userId = await this.redis.client.get(key(token));
    if (!userId) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    await this.limiter.hit(OPENS, key(token));
    const data = await this.database.transaction((tx) => this.repo.of(tx, userId), {
      platformAdmin: true,
    });
    if (!data) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    return {
      name: `lernova-data-${now.toISOString().slice(0, 10)}.html`,
      html: dataFile(data, data.profile.locale, now),
    };
  }
}
