import { Global, Module } from '@nestjs/common';
import { BRANCH_USAGE } from '../workspaces/application/branch-usage.port.js';
import { BranchLookup } from './application/branch-lookup.js';
import { BranchRepository } from './infrastructure/branch.repository.js';

/**
 * Global so workspaces (the Super Admin's workspace page) can count a center's branches without
 * importing the centers module, which depends on it.
 */
@Global()
@Module({
  providers: [BranchRepository, BranchLookup, { provide: BRANCH_USAGE, useExisting: BranchLookup }],
  exports: [BranchRepository, BRANCH_USAGE],
})
export class BranchLookupModule {}
