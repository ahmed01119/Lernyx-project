import type { Tx } from '../../../database/database.service.js';

export const STUDENT_USAGE = Symbol('STUDENT_USAGE');

/**
 * Active students of a workspace for the plan limit (D25): students who hold access that has not
 * ended (M2.1b). Provided by the commerce module through a global module, so workspaces does not
 * import commerce (commerce depends on workspaces).
 */
export interface StudentUsage {
  countActiveStudents(tx: Tx, workspaceId: string): Promise<number>;
}
