import { HttpStatus, Injectable } from '@nestjs/common';
import { type Pricing, type setPriceSchema } from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { columnsOf, termsOf } from '../domain/access-terms.js';
import { splitColumns, splitOf } from '../domain/installments.js';
import type { ProductRow } from '../infrastructure/commerce.schema.js';
import { type PriceTarget, ProductRepository } from '../infrastructure/product.repository.js';
import { checkTerms } from './check-terms.js';

type SetPrice = z.output<typeof setPriceSchema>;

/**
 * Prices of courses and books (M2.1): how much, and how long a buyer keeps access (D29). A price
 * may be set while the course or book is still a draft; visitors see it once it is published.
 */
@Injectable()
export class PricingService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ProductRepository,
    private readonly audit: AuditLogWriter,
  ) {}

  /** The current price, or null when none was ever set. */
  async get(target: PriceTarget): Promise<Pricing | null> {
    return this.database.transaction(async (tx) => {
      await this.checkTarget(tx, target);
      const product = await this.repo.find(tx, target);
      return product ? pricing(product) : null;
    });
  }

  async set(target: PriceTarget, input: SetPrice): Promise<Pricing> {
    checkTerms(input);
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      await this.checkTarget(tx, target);
      const fields = {
        pricePiasters: input.pricePiasters,
        ...columnsOf(input.access),
        ...splitColumns(input.installments),
        giftable: input.giftable,
        onSale: true,
      };
      const current = await this.repo.find(tx, target, true);
      let saved: ProductRow;
      if (!current) {
        saved = await this.repo.insert(tx, {
          ...fields,
          workspaceId: actor.workspaceId,
          createdByUserId: actor.userId,
          target,
        });
      } else {
        checkVersion(current, input.version);
        saved = await this.repo.update(tx, current.id, { ...fields, version: current.version + 1 });
      }
      await this.audit.record(tx, {
        action: 'commerce.price.set',
        entityType: target.kind === 'COURSE' ? 'course' : 'book',
        entityId: target.id,
        before: current ? described(current) : null,
        after: described(saved),
      });
      return pricing(saved);
    });
  }

  /** Takes the course or book off sale. The row stays for the sales made at that price. */
  async remove(target: PriceTarget, version: number): Promise<Pricing> {
    return this.database.transaction(async (tx) => {
      await this.checkTarget(tx, target);
      const current = await this.repo.find(tx, target, true);
      if (!current?.onSale) throw new AppError('PRICE_NOT_FOUND', HttpStatus.NOT_FOUND);
      checkVersion(current, version);
      const saved = await this.repo.update(tx, current.id, {
        pricePiasters: current.pricePiasters,
        accessKind: current.accessKind,
        accessUntil: current.accessUntil,
        accessDays: current.accessDays,
        installmentCount: current.installmentCount,
        installmentDays: current.installmentDays,
        giftable: current.giftable,
        onSale: false,
        version: current.version + 1,
      });
      await this.audit.record(tx, {
        action: 'commerce.price.remove',
        entityType: target.kind === 'COURSE' ? 'course' : 'book',
        entityId: target.id,
        before: described(current),
      });
      return pricing(saved);
    });
  }

  private async checkTarget(tx: Tx, target: PriceTarget): Promise<void> {
    if (!(await this.repo.targetExists(tx, target))) {
      throw new AppError(
        target.kind === 'COURSE' ? 'COURSE_NOT_FOUND' : 'BOOK_NOT_FOUND',
        HttpStatus.NOT_FOUND,
      );
    }
  }
}

function checkVersion(product: ProductRow, version: number | undefined): void {
  if (product.version !== version) {
    throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
      extensions: { currentVersion: product.version },
    });
  }
}

function pricing(p: ProductRow): Pricing {
  return {
    pricePiasters: p.pricePiasters,
    access: termsOf(p),
    installments: splitOf(p),
    giftable: p.giftable,
    onSale: p.onSale,
    version: p.version,
    updatedAt: p.updatedAt.toISOString(),
  };
}

function described(p: ProductRow) {
  return {
    pricePiasters: p.pricePiasters,
    access: termsOf(p),
    installments: splitOf(p) ?? undefined,
    giftable: p.giftable,
    onSale: p.onSale,
  };
}
