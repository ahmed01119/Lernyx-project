import { HttpStatus, Injectable } from '@nestjs/common';
import {
  cairoToday,
  type Coupon,
  COUPONS_MAX,
  type CouponState,
  type createCouponSchema,
  type updateCouponSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { isUniqueViolation } from '../../../database/errors.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import type { CouponRow } from '../infrastructure/commerce.schema.js';
import { CouponRepository, type CouponUses } from '../infrastructure/coupon.repository.js';
import { ProductRepository } from '../infrastructure/product.repository.js';
import { discountOf, issueOf } from './coupon-check.js';

/** The team's side of coupons (M8.1): make them, follow their use, change their limits, close them. */
@Injectable()
export class CouponsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: CouponRepository,
    private readonly products: ProductRepository,
    private readonly audit: AuditLogWriter,
  ) {}

  async list(): Promise<Coupon[]> {
    return this.database.transaction((tx) => this.all(tx));
  }

  async create(input: z.output<typeof createCouponSchema>): Promise<Coupon[]> {
    refusePast(input.expiresOn);
    const { workspaceId, userId } = actingMember();
    const { target, discount } = input;
    try {
      return await this.database.transaction(async (tx) => {
        if (target && !(await this.products.targetExists(tx, target))) {
          throw new AppError(
            target.kind === 'COURSE' ? 'COURSE_NOT_FOUND' : 'BOOK_NOT_FOUND',
            HttpStatus.NOT_FOUND,
          );
        }
        if ((await this.repo.countAll(tx, workspaceId)) >= COUPONS_MAX) {
          throw new AppError('COUPONS_LIMIT', HttpStatus.CONFLICT, {
            extensions: { limit: COUPONS_MAX },
          });
        }
        const row = await this.repo.insert(tx, {
          workspaceId,
          code: input.code,
          kind: discount.kind,
          percent: discount.kind === 'PERCENT' ? discount.percent : null,
          amountPiasters: discount.kind === 'AMOUNT' ? discount.amountPiasters : null,
          courseId: target?.kind === 'COURSE' ? target.id : null,
          bookId: target?.kind === 'BOOK' ? target.id : null,
          oncePerStudent: input.oncePerStudent,
          maxUses: input.maxUses,
          expiresOn: input.expiresOn,
          createdByUserId: userId,
        });
        await this.audit.record(tx, {
          action: 'commerce.coupon.create',
          entityType: 'coupon',
          entityId: row.id,
          after: input,
        });
        return this.all(tx);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError('COUPON_EXISTS', HttpStatus.CONFLICT);
      throw error;
    }
  }

  async update(id: string, input: z.output<typeof updateCouponSchema>): Promise<Coupon[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      const current = await this.repo.lock(tx, workspaceId, id);
      if (!current) throw new AppError('COUPON_NOT_FOUND', HttpStatus.NOT_FOUND);
      if (current.version !== input.version) {
        throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
          extensions: { currentVersion: current.version },
        });
      }
      // A day already past may stay as it is, so an old coupon can still be closed.
      if (input.expiresOn !== current.expiresOn) refusePast(input.expiresOn);
      const { maxUses, expiresOn, active } = input;
      await this.repo.update(tx, id, { maxUses, expiresOn, active, version: current.version + 1 });
      await this.audit.record(tx, {
        action: 'commerce.coupon.update',
        entityType: 'coupon',
        entityId: id,
        before: {
          maxUses: current.maxUses,
          expiresOn: current.expiresOn,
          active: current.active,
        },
        after: { code: current.code, maxUses, expiresOn, active },
      });
      return this.all(tx);
    });
  }

  private async all(tx: Tx): Promise<Coupon[]> {
    const { workspaceId } = actingMember();
    const rows = await this.repo.list(tx, workspaceId, COUPONS_MAX);
    const uses = await this.repo.uses(
      tx,
      workspaceId,
      rows.map((r) => r.coupon.id),
    );
    return rows.map(({ coupon, title }) => toCoupon(coupon, title, uses(coupon.id)));
  }
}

function refusePast(day: string | null): void {
  if (day && day < cairoToday()) {
    throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, {
      errors: [{ field: 'expiresOn', code: 'PAST' }],
    });
  }
}

function toCoupon(c: CouponRow, title: string | null, uses: CouponUses): Coupon {
  const targetId = c.courseId ?? c.bookId;
  return {
    id: c.id,
    code: c.code,
    discount: discountOf(c),
    target: targetId
      ? { kind: c.courseId ? 'COURSE' : 'BOOK', id: targetId, title: title ?? '' }
      : null,
    oncePerStudent: c.oncePerStudent,
    maxUses: c.maxUses,
    expiresOn: c.expiresOn,
    active: c.active,
    state: (issueOf(c, uses) as CouponState | null) ?? 'OPEN',
    accepted: uses.accepted,
    waiting: uses.waiting,
    createdAt: c.createdAt.toISOString(),
    version: c.version,
  };
}
