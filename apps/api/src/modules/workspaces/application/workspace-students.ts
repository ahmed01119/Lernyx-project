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

  /** True when the teacher banned the student: they cannot buy or use codes there (D50). */
  async isBanned(tx: Tx, workspaceId: string, studentUserId: string): Promise<boolean> {
    return (await this.repo.studentStatus(tx, workspaceId, studentUserId)) === 'BANNED';
  }

  /** The teacher's name and address, while the workspace is active. */
  async openWorkspace(
    tx: Tx,
    workspaceId: string,
  ): Promise<{ slug: string; name: string } | undefined> {
    const workspace = await this.repo.findWorkspace(tx, workspaceId);
    return workspace?.status === 'ACTIVE'
      ? { slug: workspace.slug, name: workspace.name }
      : undefined;
  }
}
