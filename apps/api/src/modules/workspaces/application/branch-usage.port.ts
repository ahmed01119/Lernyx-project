import type { Tx } from '../../../database/database.service.js';

export const BRANCH_USAGE = Symbol('BRANCH_USAGE');

/**
 * Branches a center keeps open (M5.1), for the Super Admin's workspace page. Provided by the
 * centers module through a global module, so workspaces does not import centers (centers
 * depends on workspaces for its guard).
 */
export interface BranchUsage {
  countOpenBranches(tx: Tx, workspaceId: string): Promise<number>;
}
