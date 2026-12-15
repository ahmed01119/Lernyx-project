import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { AdminSession } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { SecretBox } from '../../../common/crypto/secret-box.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService } from '../../../database/database.service.js';
import { RateLimiter, type RateLimit } from '../../../redis/rate-limiter.js';
import { RedisService } from '../../../redis/redis.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { verifyTotp } from '../domain/totp.js';
import { IdentityRepository } from '../infrastructure/identity.repository.js';

/** How long one TOTP verification unlocks admin endpoints for a session (device). */
export const ADMIN_MFA_SECONDS = 12 * 60 * 60;
const TOTP_ATTEMPTS: RateLimit = { name: 'admin-totp', limit: 5, windowSeconds: 15 * 60 };

const mfaKey = (sessionId: string) => `admin-mfa:${sessionId}`;

/**
 * Super Admin second factor (D51 AU3). After a normal sign-in, the admin enters a TOTP code; the
 * verification is bound to that refresh session (device) for 12 hours. Signing out or revoking
 * the session ends it, because access tokens of a revoked session expire within 15 minutes.
 */
@Injectable()
export class AdminAuthService {
  private readonly box: SecretBox;

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: IdentityRepository,
    private readonly redis: RedisService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditLogWriter,
    @Inject(ENV) env: Env,
  ) {
    this.box = new SecretBox(env.DATA_ENCRYPTION_KEY);
  }

  async session(userId: string, sessionId: string): Promise<AdminSession> {
    const isAdmin = await this.database.transaction((tx) => this.repo.isPlatformAdmin(tx, userId));
    if (!isAdmin) return { isAdmin: false, mfaVerified: false, mfaExpiresAt: null };
    const ttl = await this.redis.client.ttl(mfaKey(sessionId));
    return {
      isAdmin: true,
      mfaVerified: ttl > 0,
      mfaExpiresAt: ttl > 0 ? new Date(Date.now() + ttl * 1000).toISOString() : null,
    };
  }

  async verify(userId: string, sessionId: string, code: string): Promise<AdminSession> {
    await this.limiter.hit(TOTP_ATTEMPTS, userId);
    const verified = await this.database.transaction(async (tx) => {
      const admin = await this.repo.findPlatformAdmin(tx, userId);
      if (!admin) throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN);
      const step = verifyTotp(
        this.box.decrypt(admin.totpSecret),
        code,
        Date.now(),
        admin.totpLastStep,
      );
      if (step === null || !(await this.repo.claimTotpStep(tx, userId, step))) return false;
      await this.audit.record(tx, {
        action: 'admin.mfa.verify',
        entityType: 'user',
        entityId: userId,
        actorType: 'PLATFORM_ADMIN',
      });
      return true;
    });
    if (!verified) throw new AppError('ADMIN_MFA_INVALID', HttpStatus.UNAUTHORIZED);
    await this.limiter.reset(TOTP_ATTEMPTS, userId);
    await this.redis.client.set(mfaKey(sessionId), userId, 'EX', ADMIN_MFA_SECONDS);
    return this.session(userId, sessionId);
  }

  /** For AdminGuard: an active Super Admin whose session passed TOTP. */
  async check(userId: string, sessionId: string): Promise<'OK' | 'NOT_ADMIN' | 'MFA_REQUIRED'> {
    const isAdmin = await this.database.transaction((tx) => this.repo.isPlatformAdmin(tx, userId));
    if (!isAdmin) return 'NOT_ADMIN';
    const owner = await this.redis.client.get(mfaKey(sessionId));
    return owner === userId ? 'OK' : 'MFA_REQUIRED';
  }
}
