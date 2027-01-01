import type { Tx } from '../../../database/database.service.js';

/**
 * Lets other modules react to workspace events inside the same transaction without the
 * workspaces module depending on them (platform billing starts the free trial on approval).
 */
export interface WorkspaceLifecycle {
  /** Called in the approval transaction, scoped to the approved workspace. */
  onApproved(tx: Tx, workspaceId: string, type: 'TEACHER' | 'CENTER'): Promise<void>;
}

export const WORKSPACE_LIFECYCLE = Symbol('WORKSPACE_LIFECYCLE');
