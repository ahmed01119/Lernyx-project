import { Injectable } from '@nestjs/common';
import type { Tx } from '../../../database/database.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { FamilyRepository } from '../infrastructure/family.repository.js';

/** Who a parent follows, for other modules (section 7.1). */
@Injectable()
export class FamilyLookup {
  constructor(
    private readonly repo: FamilyRepository,
    private readonly accounts: AccountDirectory,
  ) {}

  /** The children this person follows now. Runs in their own scope. */
  async childrenOf(tx: Tx, userId: string): Promise<{ id: string; name: string }[]> {
    const ids = (await this.repo.childrenOf(tx, userId)).map((l) => l.studentUserId);
    const names = await this.accounts.findMany(tx, ids);
    return ids.map((id) => ({ id, name: names.get(id)?.fullName ?? '' }));
  }
}
