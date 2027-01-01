import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type createTransferAccountSchema,
  TRANSFER_ACCOUNTS_MAX,
  type TransferAccount,
  type updateTransferAccountSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService } from '../../../database/database.service.js';
import { isUniqueViolation } from '../../../database/errors.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { actingMember } from '../../workspaces/application/acting-member.js';
import type { TransferAccountRow } from '../infrastructure/commerce.schema.js';
import { PaymentRepository } from '../infrastructure/payment.repository.js';

/**
 * Where students send money (M2.3). The owner alone sees and changes these, and every change is
 * audited with the numbers before and after: a wrong one sends students' money to a stranger.
 */
@Injectable()
export class TransferAccountsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: PaymentRepository,
    private readonly audit: AuditLogWriter,
  ) {}

  async list(): Promise<TransferAccount[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction(async (tx) =>
      (await this.repo.accounts(tx, workspaceId)).map(toAccount),
    );
  }

  async create(input: z.output<typeof createTransferAccountSchema>): Promise<TransferAccount> {
    const actor = actingMember();
    return refuseTwice(() =>
      this.database.transaction(async (tx) => {
        const existing = await this.repo.accounts(tx, actor.workspaceId);
        if (existing.length >= TRANSFER_ACCOUNTS_MAX) {
          throw new AppError('TRANSFER_ACCOUNTS_LIMIT', HttpStatus.CONFLICT, {
            extensions: { limit: TRANSFER_ACCOUNTS_MAX },
          });
        }
        const row = await this.repo.insertAccount(tx, {
          ...input,
          workspaceId: actor.workspaceId,
          createdByUserId: actor.userId,
        });
        await this.audit.record(tx, {
          action: 'commerce.transfer_account.create',
          entityType: 'transfer_account',
          entityId: row.id,
          after: described(row),
        });
        return toAccount(row);
      }),
    );
  }

  async update(
    id: string,
    input: z.output<typeof updateTransferAccountSchema>,
  ): Promise<TransferAccount> {
    return refuseTwice(() =>
      this.database.transaction(async (tx) => {
        const current = await this.repo.account(tx, id, true);
        if (!current) throw new AppError('TRANSFER_ACCOUNT_NOT_FOUND', HttpStatus.NOT_FOUND);
        if (current.version !== input.version) {
          throw new AppError('VERSION_CONFLICT', HttpStatus.CONFLICT, {
            extensions: { currentVersion: current.version },
          });
        }
        const row = await this.repo.updateAccount(tx, id, {
          method: input.method,
          account: input.account,
          holderName: input.holderName,
          active: input.active,
          version: current.version + 1,
        });
        await this.audit.record(tx, {
          action: 'commerce.transfer_account.update',
          entityType: 'transfer_account',
          entityId: id,
          before: described(current),
          after: described(row),
        });
        return toAccount(row);
      }),
    );
  }
}

/** The same number twice, whether open or closed, is one account. */
async function refuseTwice<T>(save: () => Promise<T>): Promise<T> {
  try {
    return await save();
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AppError('TRANSFER_ACCOUNT_EXISTS', HttpStatus.CONFLICT);
    }
    throw error;
  }
}

function toAccount(row: TransferAccountRow): TransferAccount {
  const { id, method, account, holderName, active, version } = row;
  return { id, method, account, holderName, active, version };
}

function described(row: TransferAccountRow) {
  const { method, account, holderName, active } = row;
  return { method, account, holderName, active };
}
