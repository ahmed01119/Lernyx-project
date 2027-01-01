import type { Tx } from '../../../database/database.service.js';

export const MEDIA_USAGE = Symbol('MEDIA_USAGE');

/**
 * Storage a workspace's files take, for the plan usage view. Provided by the content module
 * through a global module, so workspaces does not import content (content depends on workspaces).
 */
export interface MediaUsage {
  usedBytes(tx: Tx, workspaceId: string): Promise<number>;
}
