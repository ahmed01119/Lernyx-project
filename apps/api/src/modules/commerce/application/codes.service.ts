import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  type AccessCodeItem,
  cairoToday,
  CODE_BATCH_LIST_MAX,
  type CodeBatch,
  type CodeBatchDetail,
  type CodeExport,
  type createCodeBatchSchema,
  formatCode,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import { columnsOf, termsOf } from '../domain/access-terms.js';
import { CodeVault } from '../domain/code-vault.js';
import { CodeRepository, type NewCode } from '../infrastructure/code.repository.js';
import type { AccessCodeBatchRow, AccessCodeRow } from '../infrastructure/commerce.schema.js';
import { ProductRepository } from '../infrastructure/product.repository.js';

type CreateBatch = z.output<typeof createCodeBatchSchema>;
type ListedBatch = Awaited<ReturnType<CodeRepository['listBatches']>>[number];

/** Rounds of making up codes whose hash was taken before giving up (never expected past one). */
const MAX_ROUNDS = 5;

/**
 * Prepaid access codes, the teacher's side (M2.2a, D8): make a batch for a course or book, see
 * which codes were used, print them again, and disable lost ones. Students use them in M2.2b.
 */
@Injectable()
export class CodesService {
  private readonly vault: CodeVault;

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: CodeRepository,
    private readonly products: ProductRepository,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
    @Inject(ENV) env: Env,
  ) {
    this.vault = new CodeVault(env.DATA_ENCRYPTION_KEY);
  }

  async list(): Promise<CodeBatch[]> {
    return this.database.transaction(async (tx) => {
      const rows = await this.repo.listBatches(tx, CODE_BATCH_LIST_MAX);
      const people = await this.accounts.findMany(
        tx,
        rows.map((r) => r.batch.createdByUserId),
      );
      return rows.map((r) => toBatch(r, people.get(r.batch.createdByUserId)?.fullName ?? null));
    });
  }

  async detail(id: string): Promise<CodeBatchDetail> {
    return this.database.transaction(async (tx) => {
      const batch = await this.one(tx, id);
      const codes = await this.repo.codes(tx, id);
      const people = await this.accounts.findMany(
        tx,
        codes.flatMap((c) => (c.redeemedByUserId ? [c.redeemedByUserId] : [])),
      );
      const items: AccessCodeItem[] = codes.map((c) => {
        const person = c.redeemedByUserId ? people.get(c.redeemedByUserId) : undefined;
        return {
          id: c.id,
          tail: c.tail,
          state: c.state,
          redeemedBy: person ? { id: person.id, fullName: person.fullName } : null,
          redeemedAt: c.redeemedAt?.toISOString() ?? null,
          version: c.version,
        };
      });
      return { ...batch, codes: items };
    });
  }

  async create(input: CreateBatch): Promise<CodeBatch> {
    const today = cairoToday();
    const errors = [
      ...(input.access.kind === 'UNTIL_DATE' && input.access.until < today
        ? [{ field: 'access.until', code: 'PAST' }]
        : []),
      ...(input.redeemBy && input.redeemBy < today ? [{ field: 'redeemBy', code: 'PAST' }] : []),
    ];
    if (errors.length) throw new AppError('VALIDATION_FAILED', HttpStatus.BAD_REQUEST, { errors });
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      if (!(await this.products.targetExists(tx, input.target))) {
        throw new AppError(
          input.target.kind === 'COURSE' ? 'COURSE_NOT_FOUND' : 'BOOK_NOT_FOUND',
          HttpStatus.NOT_FOUND,
        );
      }
      const product = await this.products.find(tx, input.target);
      const batch = await this.repo.insertBatch(tx, {
        workspaceId: actor.workspaceId,
        target: input.target,
        productId: product?.onSale ? product.id : null,
        label: input.label,
        ...columnsOf(input.access),
        redeemBy: input.redeemBy,
        count: input.count,
        createdByUserId: actor.userId,
      });
      let missing = input.count;
      for (let round = 0; missing > 0; round++) {
        if (round === MAX_ROUNDS) throw new Error('Could not make unique access codes');
        missing -= await this.repo.insertCodes(tx, actor.workspaceId, batch.id, this.make(missing));
      }
      await this.audit.record(tx, {
        action: 'commerce.codes.generate',
        entityType: 'access_code_batch',
        entityId: batch.id,
        after: {
          target: input.target,
          count: input.count,
          label: input.label,
          access: input.access,
          redeemBy: input.redeemBy,
        },
      });
      return this.one(tx, batch.id);
    });
  }

  /** The batch's codes in full, for printing or a file. Audited, since it shows sellable codes. */
  async export(id: string): Promise<CodeExport> {
    return this.database.transaction(async (tx) => {
      const batch = await this.one(tx, id);
      const sealed = await this.repo.sealedCodes(tx, id);
      await this.audit.record(tx, {
        action: 'commerce.codes.export',
        entityType: 'access_code_batch',
        entityId: id,
        after: { count: sealed.length },
      });
      return {
        batch,
        codes: sealed.map((c) => ({
          code: formatCode(this.vault.open(c.codeSealed)),
          state: c.state,
        })),
      };
    });
  }

  /** Stops every code of the batch not used yet (cards lost or no longer sold). */
  async disableBatch(id: string, version: number): Promise<CodeBatch> {
    const actor = actingMember();
    return this.database.transaction(async (tx) => {
      const batch = await this.lockedBatch(tx, id, version);
      const disabled = await this.repo.disableAvailable(tx, id, actor.userId);
      await this.repo.updateBatch(tx, id, batch.version + 1);
      await this.audit.record(tx, {
        action: 'commerce.codes.disable',
        entityType: 'access_code_batch',
        entityId: id,
        after: { disabled },
      });
      return this.one(tx, id);
    });
  }

  /** Stops one code not used yet. */
  async disableCode(id: string, version: number): Promise<void> {
    const actor = actingMember();
    await this.database.transaction(async (tx) => {
      const code = await this.lockedCode(tx, id, version);
      await this.repo.disableCode(tx, code, actor.userId);
      await this.audit.record(tx, {
        action: 'commerce.code.disable',
        entityType: 'access_code',
        entityId: id,
        before: { batchId: code.batchId, tail: code.tail },
      });
    });
  }

  private make(n: number): NewCode[] {
    return Array.from({ length: n }, () => {
      const code = this.vault.make();
      return {
        codeHash: this.vault.hash(code),
        codeSealed: this.vault.seal(code),
        tail: code.slice(-4),
      };
    });
  }

  private async one(tx: Tx, id: string): Promise<CodeBatch> {
    const [row] = await this.repo.listBatches(tx, 1, id);
    if (!row) throw new AppError('CODE_BATCH_NOT_FOUND', HttpStatus.NOT_FOUND);
    const people = await this.accounts.findMany(tx, [row.batch.createdByUserId]);
    return toBatch(row, people.get(row.batch.createdByUserId)?.fullName ?? null);
  }

  private async lockedBatch(tx: Tx, id: string, version: number): Promise<AccessCodeBatchRow> {
    const batch = await this.repo.findBatch(tx, id, true);
    if (!batch) throw new AppError('CODE_BATCH_NOT_FOUND', HttpStatus.NOT_FOUND);
    checkVersion(batch.version, version);
    return batch;
  }

  private async lockedCode(tx: Tx, id: string, version: number): Promise<AccessCodeRow> {
    const code = await this.repo.findCode(tx, id, true);
    // Only a code not used yet can be stopped; a used one already gave its access.
    if (!code || code.state !== 'AVAILABLE') {
      throw new AppError('ACCESS_CODE_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    checkVersion(code.version, version);
    return code;
  }
}

function checkVersion(current: number, sent: number): void {
  if (current !== sent) {
    throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
      extensions: { currentVersion: current },
    });
  }
}

function toBatch(row: ListedBatch, createdBy: string | null): CodeBatch {
  const b = row.batch;
  return {
    id: b.id,
    target: {
      kind: b.kind,
      id: (b.courseId ?? b.bookId)!,
      title: row.courseTitle ?? row.bookTitle ?? '',
    },
    label: b.label,
    access: termsOf(b),
    redeemBy: b.redeemBy,
    expired: row.expired,
    count: b.count,
    redeemed: row.redeemed,
    disabled: row.disabled,
    available: row.available,
    createdBy,
    createdAt: b.createdAt.toISOString(),
    version: b.version,
  };
}
