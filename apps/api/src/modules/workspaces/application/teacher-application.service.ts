import { HttpStatus, Injectable } from '@nestjs/common';
import {
  PRESET_ROLES,
  slugSchema,
  type SlugAvailability,
  type TeacherApplication,
  type teacherApplicationSchema,
  type WorkspaceSummary,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { isUniqueViolation } from '../../../database/errors.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import type { WorkspaceRow } from '../infrastructure/workspaces.schema.js';
import { WorkspacesRepository } from '../infrastructure/workspaces.repository.js';
import { WorkspaceAccessService } from './workspace-access.service.js';

type ApplicationInput = z.output<typeof teacherApplicationSchema>;

// English names stored with the presets; the web app shows a translated name per preset key.
const PRESET_NAMES: Record<keyof typeof PRESET_ROLES, string> = {
  SUPPORT: 'Support',
  FINANCE: 'Finance',
  GRADING: 'Grading',
  CONTENT: 'Content',
  STUDENT_AFFAIRS: 'Student affairs',
  SUPERVISOR: 'Supervisor',
};

const slugTaken = () =>
  new AppError('SLUG_TAKEN', HttpStatus.CONFLICT, { errors: [{ field: 'slug', code: 'TAKEN' }] });

/**
 * Teacher onboarding (D65): a teacher with a verified email applies for a workspace, which stays
 * PENDING_APPROVAL until a platform admin approves it (M0.5). Nothing can be prepared before that:
 * every workspace route refuses a workspace that is not ACTIVE.
 */
@Injectable()
export class TeacherApplicationService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: WorkspacesRepository,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
    private readonly access: WorkspaceAccessService,
  ) {}

  async submit(userId: string, input: ApplicationInput): Promise<TeacherApplication> {
    try {
      return await this.database.transaction(async (tx) => {
        const account = await this.accounts.find(tx, userId);
        if (!account?.emailVerified) {
          throw new AppError('TEACHER_EMAIL_REQUIRED', HttpStatus.FORBIDDEN);
        }
        if (await this.repo.findTeacherWorkspaceOf(tx, userId)) {
          throw new AppError('TEACHER_WORKSPACE_EXISTS', HttpStatus.CONFLICT);
        }
        if (await this.repo.isSlugTaken(tx, input.slug)) throw slugTaken();

        const workspace = await this.repo.insertWorkspace(tx, {
          type: 'TEACHER',
          name: input.workspaceName,
          slug: input.slug,
          ownerUserId: userId,
          contactPhone: input.phone ?? null,
        });
        await setWorkspaceScope(tx, workspace.id);
        await this.repo.insertMember(tx, {
          workspaceId: workspace.id,
          userId,
          isOwner: true,
          extraPermissions: [],
        });
        await this.repo.insertRoles(
          tx,
          Object.entries(PRESET_ROLES).map(([key, permissions]) => ({
            workspaceId: workspace.id,
            name: PRESET_NAMES[key as keyof typeof PRESET_ROLES],
            description: null,
            presetKey: key,
            permissions: [...permissions],
          })),
        );
        await this.audit.record(tx, {
          action: 'workspace.application.submit',
          entityType: 'workspace',
          entityId: workspace.id,
          after: { name: workspace.name, slug: workspace.slug },
        });
        return toApplication(workspace);
      });
    } catch (error) {
      // Two submissions racing for one slug or one account: the unique indexes decide.
      if (isUniqueViolation(error)) throw slugTaken();
      throw error;
    }
  }

  async mine(userId: string): Promise<TeacherApplication | null> {
    return this.database.transaction(async (tx) => {
      const workspace = await this.repo.findTeacherWorkspaceOf(tx, userId);
      return workspace ? toApplication(workspace) : null;
    });
  }

  /** Edits an application that is waiting or was rejected; a rejected one goes back to the queue. */
  async update(userId: string, input: ApplicationInput): Promise<TeacherApplication> {
    try {
      const updated = await this.database.transaction(async (tx) => {
        const workspace = await this.repo.findTeacherWorkspaceOf(tx, userId);
        if (!workspace) throw new AppError('WORKSPACE_NOT_FOUND', HttpStatus.NOT_FOUND);
        if (workspace.status !== 'PENDING_APPROVAL' && workspace.status !== 'REJECTED') {
          throw new AppError('APPLICATION_NOT_EDITABLE', HttpStatus.CONFLICT);
        }
        if (await this.repo.isSlugTaken(tx, input.slug, workspace.id)) throw slugTaken();
        await setWorkspaceScope(tx, workspace.id);
        const row = await this.repo.resubmitApplication(tx, workspace.id, {
          name: input.workspaceName,
          slug: input.slug,
          contactPhone: input.phone ?? null,
        });
        await this.audit.record(tx, {
          action: 'workspace.application.resubmit',
          entityType: 'workspace',
          entityId: workspace.id,
          before: { name: workspace.name, slug: workspace.slug, status: workspace.status },
          after: { name: row.name, slug: row.slug, status: row.status },
        });
        return row;
      });
      await this.access.invalidate(updated.id);
      return toApplication(updated);
    } catch (error) {
      if (isUniqueViolation(error)) throw slugTaken();
      throw error;
    }
  }

  async slugAvailability(rawSlug: string, userId: string): Promise<SlugAvailability> {
    const parsed = slugSchema.safeParse(rawSlug);
    if (!parsed.success) {
      return {
        slug: rawSlug,
        available: false,
        reason: parsed.error.issues[0]?.message ?? 'INVALID',
      };
    }
    const slug = parsed.data;
    const taken = await this.database.transaction(async (tx: Tx) => {
      // The user's own application keeps its slug when edited.
      const own = await this.repo.findTeacherWorkspaceOf(tx, userId);
      return this.repo.isSlugTaken(tx, slug, own?.id);
    });
    return { slug, available: !taken, reason: taken ? 'TAKEN' : null };
  }

  /** Every workspace the user owns or works in, including ones still awaiting approval. */
  async myWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
    return this.database.transaction(
      async (tx) => {
        const memberships = await this.repo.listMemberships(tx, userId);
        return memberships.map(({ workspace, member }) => toSummary(workspace, member.isOwner));
      },
      { userId },
    );
  }
}

export function toSummary(workspace: WorkspaceRow, isOwner: boolean): WorkspaceSummary {
  return {
    id: workspace.id,
    type: workspace.type,
    name: workspace.name,
    slug: workspace.slug,
    status: workspace.status,
    rejectionReason: workspace.rejectionReason,
    isOwner,
  };
}

function toApplication(workspace: WorkspaceRow): TeacherApplication {
  return {
    workspace: toSummary(workspace, true),
    contactPhone: workspace.contactPhone,
    submittedAt: workspace.submittedAt.toISOString(),
    reviewedAt: workspace.reviewedAt?.toISOString() ?? null,
  };
}
