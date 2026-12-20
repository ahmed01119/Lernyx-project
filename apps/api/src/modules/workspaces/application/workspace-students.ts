import { Injectable } from '@nestjs/common';
import type { Tx } from '../../../database/database.service.js';
import { WorkspacesRepository } from '../infrastructure/workspaces.repository.js';

/**
 * Students' membership of a workspace, for other modules (section 7.1). A student joins the
 * workspace the first time they get access to something in it (M2.1b).
 */
@Injectable()
export class WorkspaceStudents {
  constructor(private readonly repo: WorkspacesRepository) {}

  /** Makes the student an active member of the workspace, in the caller's transaction. */
  async enrol(tx: Tx, workspaceId: string, studentUserId: string): Promise<void> {
    await this.repo.enrolStudent(tx, workspaceId, studentUserId);
  }
}
