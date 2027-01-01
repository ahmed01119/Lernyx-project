import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type Bundle,
  BUNDLES_MAX,
  type BundleState,
  cairoToday,
  type CouponTargetOption,
  type createBundleSchema,
  type updateBundleSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { columnsOf, termsOf } from '../domain/access-terms.js';
import { splitColumns, splitOf } from '../domain/installments.js';
import { AccessRepository } from '../infrastructure/access.repository.js';
import {
  type BundleContent,
  BundleRepository,
  separately,
} from '../infrastructure/bundle.repository.js';
import type { ProductRow } from '../infrastructure/commerce.schema.js';
import { ProductRepository } from '../infrastructure/product.repository.js';
import { targetNotFound } from '../infrastructure/sale-target.js';
import { checkTerms } from './check-terms.js';

type Create = z.output<typeof createBundleSchema>;
type Update = z.output<typeof updateBundleSchema>;

/**
 * Bundles (M8.2, D112): the team puts courses and books together at one price. Drafts may go in;
 * students see the bundle once everything in it is published.
 */
@Injectable()
export class BundlesService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: BundleRepository,
    private readonly products: ProductRepository,
    private readonly access: AccessRepository,
    private readonly audit: AuditLogWriter,
  ) {}

  async list(): Promise<Bundle[]> {
    return this.database.transaction((tx) => this.all(tx));
  }

  /** Bundles on sale, for a coupon to be made for one. */
  async options(): Promise<CouponTargetOption[]> {
    const { workspaceId } = actingMember();
    const rows = await this.database.transaction((tx) =>
      this.repo.list(tx, workspaceId, BUNDLES_MAX),
    );
    return rows
      .filter((r) => r.product.onSale)
      .map(({ bundle }) => ({ kind: 'BUNDLE', id: bundle.id, title: bundle.title }));
  }

  async create(input: Create): Promise<Bundle[]> {
    checkTerms(input);
    const { workspaceId, userId } = actingMember();
    return this.database.transaction(async (tx) => {
      await this.checkItems(tx, input);
      if ((await this.repo.countAll(tx, workspaceId)) >= BUNDLES_MAX) {
        throw new AppError('BUNDLES_LIMIT', HttpStatus.CONFLICT, {
          extensions: { limit: BUNDLES_MAX },
        });
      }
      const bundle = await this.repo.insert(tx, {
        workspaceId,
        title: input.title,
        description: input.description || null,
        createdByUserId: userId,
      });
      await this.repo.setItems(tx, workspaceId, bundle.id, input.items);
      await this.products.insert(tx, {
        workspaceId,
        createdByUserId: userId,
        target: { kind: 'BUNDLE', id: bundle.id },
        pricePiasters: input.pricePiasters,
        ...columnsOf(input.access),
        ...splitColumns(input.installments),
        giftable: input.giftable,
        onSale: true,
      });
      await this.audit.record(tx, {
        action: 'commerce.bundle.create',
        entityType: 'bundle',
        entityId: bundle.id,
        after: input,
      });
      return this.all(tx);
    });
  }

  async update(id: string, input: Update): Promise<Bundle[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) => {
      // With the workspace's receipts: one being sent sees the bundle before or after, not between.
      await this.access.lockWorkspace(tx, workspaceId);
      const [current] = await this.repo.list(tx, workspaceId, 1, id);
      if (!current) throw targetNotFound({ kind: 'BUNDLE', id });
      const { bundle, product } = current;
      if (bundle.version !== input.version) {
        throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
          extensions: { currentVersion: bundle.version },
        });
      }
      // One whose day has passed can still be stopped as it is.
      if (input.onSale) checkTerms(input);
      const before = (await this.repo.contents(tx, [id]))(id);
      const kept = new Set(before.map((i) => i.id));
      await this.checkItems(tx, { items: input.items.filter((i) => !kept.has(i.id)) });
      await this.repo.update(tx, id, {
        title: input.title,
        description: input.description || null,
        version: bundle.version + 1,
      });
      await this.repo.setItems(tx, workspaceId, id, input.items);
      await this.products.update(tx, product.id, {
        pricePiasters: input.pricePiasters,
        ...columnsOf(input.access),
        ...splitColumns(input.installments),
        giftable: input.giftable,
        onSale: input.onSale,
        version: product.version + 1,
      });
      await this.audit.record(tx, {
        action: 'commerce.bundle.update',
        entityType: 'bundle',
        entityId: id,
        before: {
          title: bundle.title,
          items: before.map(({ kind, id: itemId }) => ({ kind, id: itemId })),
          pricePiasters: product.pricePiasters,
          access: termsOf(product),
          installments: splitOf(product) ?? undefined,
          giftable: product.giftable,
          onSale: product.onSale,
        },
        after: input,
      });
      return this.all(tx);
    });
  }

  private async checkItems(tx: Tx, { items }: Pick<Create, 'items'>): Promise<void> {
    for (const item of items) {
      if (!(await this.products.targetExists(tx, item))) throw targetNotFound(item);
    }
  }

  private async all(tx: Tx): Promise<Bundle[]> {
    const { workspaceId } = actingMember();
    const rows = await this.repo.list(tx, workspaceId, BUNDLES_MAX);
    const contents = await this.repo.contents(
      tx,
      rows.map((r) => r.bundle.id),
    );
    const sold = await this.repo.sold(tx, workspaceId);
    return rows.map(({ bundle, product }) => {
      const items = contents(bundle.id);
      return {
        id: bundle.id,
        title: bundle.title,
        description: bundle.description,
        items: items.map(({ kind, id, title, live }) => ({ kind, id, title, live })),
        pricePiasters: product.pricePiasters,
        separatePiasters: separately(items),
        access: termsOf(product),
        installments: splitOf(product),
        giftable: product.giftable,
        onSale: product.onSale,
        state: stateOf(product, items),
        sold: sold.get(bundle.id) ?? 0,
        version: bundle.version,
      };
    });
  }
}

function stateOf(product: ProductRow, items: BundleContent[]): BundleState {
  if (!product.onSale) return 'STOPPED';
  if (product.accessUntil && product.accessUntil < cairoToday()) return 'ENDED';
  return items.every((i) => i.live) ? 'ON_SALE' : 'INCOMPLETE';
}
