import type { Permission } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';

/**
 * Port answered by the workspaces module (section 7.1): who in the scoped workspace holds a
 * permission, and the workspace's address and name for links and words.
 */
export interface TeamDirectory {
  /** Active members of the scoped workspace holding `permission` (the owner holds all). */
  usersWithPermission(tx: Tx, permission: Permission): Promise<string[]>;
  workspace(tx: Tx, workspaceId: string): Promise<{ slug: string; name: string } | undefined>;
}

export const TEAM_DIRECTORY = Symbol('TEAM_DIRECTORY');
