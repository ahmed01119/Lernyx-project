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

  /** Whether the student has joined this teacher, and still may buy there; undefined: never joined. */
  async standing(
    tx: Tx,
    workspaceId: string,
    studentUserId: string,
  ): Promise<'ACTIVE' | 'OTHER' | undefined> {
    const status = await this.repo.studentStatus(tx, workspaceId, studentUserId);
    return status && (status === 'ACTIVE' ? 'ACTIVE' : 'OTHER');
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

  /** The same by the teacher's address, with the workspace's id. */
  async openWorkspaceBySlug(
    tx: Tx,
    slug: string,
  ): Promise<{ id: string; slug: string; name: string } | undefined> {
    const workspace = await this.repo.findBySlug(tx, slug.toLowerCase());
    return workspace?.status === 'ACTIVE'
      ? { id: workspace.id, slug: workspace.slug, name: workspace.name }
      : undefined;
  }

  /** The teacher's name and address whatever the workspace's state, for a student's own records. */
  async workspaceName(
    tx: Tx,
    workspaceId: string,
  ): Promise<{ slug: string; name: string } | undefined> {
    const workspace = await this.repo.findWorkspace(tx, workspaceId);
    return workspace && { slug: workspace.slug, name: workspace.name };
  }
}
