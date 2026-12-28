import { Injectable } from '@nestjs/common';
import type { Tx } from '../../../database/database.service.js';
import type { BranchUsage } from '../../workspaces/application/branch-usage.port.js';
import { BranchRepository } from '../infrastructure/branch.repository.js';

/** Open branches of a center, for other modules (M5.1). */
@Injectable()
export class BranchLookup implements BranchUsage {
  constructor(private readonly repo: BranchRepository) {}

  countOpenBranches(tx: Tx, workspaceId: string): Promise<number> {
    return this.repo.countOpen(tx, workspaceId);
  }
}
