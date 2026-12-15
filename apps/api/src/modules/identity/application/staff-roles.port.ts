import type { Tx } from '../../../database/database.service.js';

/**
 * Port answered by the workspaces module: which staff roles a user holds on the platform.
 * Identity uses it for the device limit, the session lifetime and the roles shown in `/me`,
 * without reading workspace tables itself (section 7.1: modules never read each other's tables).
 */
export interface StaffRolesLookup {
  rolesOf(tx: Tx, userId: string): Promise<{ isTeacher: boolean; isAssistant: boolean }>;
}

export const STAFF_ROLES_LOOKUP = Symbol('STAFF_ROLES_LOOKUP');
