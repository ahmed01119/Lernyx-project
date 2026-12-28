import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { BRANCH_USAGE, type BranchUsage } from './branch-usage.port.js';
import { STUDENT_USAGE, type StudentUsage } from './student-usage.port.js';
import type {
  AdminWorkspaceDetail,
  AdminWorkspaceSummary,
  Governorate,
  WorkspaceStatus,
} from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { MAIL_SENDER, type MailSender } from '../../../common/mail/mail-sender.js';
import { requestContext } from '../../../common/request-context/request-context.js';
import { ENV } from '../../../config/config.module.js';
import type { Env } from '../../../config/env.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import {
  AccountDirectory,
  type AccountInfo,
} from '../../identity/application/account-directory.js';
import type { WorkspaceRow } from '../infrastructure/workspaces.schema.js';
import { WorkspacesRepository } from '../infrastructure/workspaces.repository.js';
import { WORKSPACE_LIFECYCLE, type WorkspaceLifecycle } from './workspace-lifecycle.port.js';
import { WorkspaceAccessService } from './workspace-access.service.js';

type Decision = 'approve' | 'reject' | 'suspend' | 'reactivate';

// Which status each decision starts from and leads to.
const TRANSITIONS: Record<Decision, { from: WorkspaceStatus; to: WorkspaceStatus }> = {
  approve: { from: 'PENDING_APPROVAL', to: 'ACTIVE' },
  reject: { from: 'PENDING_APPROVAL', to: 'REJECTED' },
  suspend: { from: 'ACTIVE', to: 'SUSPENDED' },
  reactivate: { from: 'SUSPENDED', to: 'ACTIVE' },
};

/**
 * Super Admin review of teacher applications and workspace status (D23, D65). Runs only behind
 * AdminGuard, whose platform-admin scope lets row-level security show every workspace.
 */
@Injectable()
export class AdminWorkspacesService {
  private readonly logger = new Logger(AdminWorkspacesService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: WorkspacesRepository,
    private readonly accounts: AccountDirectory,
    private readonly audit: AuditLogWriter,
    private readonly access: WorkspaceAccessService,
    @Inject(WORKSPACE_LIFECYCLE) private readonly lifecycle: WorkspaceLifecycle,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
    @Inject(ENV) private readonly env: Env,
    @Inject(STUDENT_USAGE) private readonly students: StudentUsage,
    @Inject(BRANCH_USAGE) private readonly branches: BranchUsage,
  ) {}

  async list(query: {
    status?: WorkspaceStatus;
    type?: 'TEACHER' | 'CENTER';
    q?: string;
    cursor?: string;
    limit: number;
  }): Promise<{ data: AdminWorkspaceSummary[]; nextCursor: string | null }> {
    return this.database.transaction(async (tx) => {
      // An email in the search box finds the owner's workspace.
      const owner = query.q?.includes('@')
        ? await this.accounts.findByVerifiedEmail(tx, query.q.toLowerCase())
        : undefined;
      const rows = await this.repo.adminListWorkspaces(
        tx,
        { status: query.status, type: query.type, q: query.q, ownerUserId: owner?.id },
        query.limit + 1,
        query.cursor,
      );
      const page = rows.slice(0, query.limit);
      const owners = await this.accounts.findMany(
        tx,
        page.map((w) => w.ownerUserId),
      );
      return {
        data: page.map((w) => toAdminSummary(w, owners.get(w.ownerUserId))),
        nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
      };
    });
  }

  async detail(id: string): Promise<AdminWorkspaceDetail> {
    return this.database.transaction(async (tx) => {
      const workspace = await this.found(tx, id);
      return this.toDetail(tx, workspace);
    });
  }

  async decide(id: string, decision: Decision, reason?: string): Promise<AdminWorkspaceDetail> {
    const { from, to } = TRANSITIONS[decision];
    const adminUserId = requestContext.get()!.userId!;
    const { detail, owner } = await this.database.transaction(async (tx) => {
      const workspace = await this.found(tx, id);
      if (workspace.status !== from) {
        throw new AppError('WORKSPACE_STATUS_CONFLICT', HttpStatus.CONFLICT, {
          extensions: { currentStatus: workspace.status },
        });
      }
      // Audit rows and subscription rows belong to the reviewed workspace.
      await setWorkspaceScope(tx, workspace.id);
      const updated = await this.repo.setWorkspaceStatus(tx, workspace.id, {
        status: to,
        ...(decision === 'approve' || decision === 'reject'
          ? { reviewedAt: new Date(), reviewedByUserId: adminUserId }
          : {}),
        rejectionReason: decision === 'reject' || decision === 'suspend' ? (reason ?? null) : null,
      });
      if (decision === 'approve') await this.lifecycle.onApproved(tx, workspace.id, workspace.type);
      await this.audit.record(tx, {
        action: `workspace.${decision}`,
        entityType: 'workspace',
        entityId: workspace.id,
        before: { status: workspace.status },
        after: { status: to, reason: reason ?? null },
      });
      return {
        detail: await this.toDetail(tx, updated),
        owner: await this.accounts.find(tx, workspace.ownerUserId),
      };
    });
    await this.access.invalidate(id);
    if (owner?.email) await this.notify(owner, decision, detail.name, reason);
    return detail;
  }

  private async found(tx: Tx, id: string): Promise<WorkspaceRow> {
    const workspace = await this.repo.findWorkspace(tx, id);
    if (!workspace) throw new AppError('WORKSPACE_NOT_FOUND', HttpStatus.NOT_FOUND);
    return workspace;
  }

  private async toDetail(tx: Tx, workspace: WorkspaceRow): Promise<AdminWorkspaceDetail> {
    const owner = await this.accounts.find(tx, workspace.ownerUserId);
    return {
      ...toAdminSummary(workspace, owner),
      staffCount: await this.repo.countStaff(tx, workspace.id),
      teacherCount: await this.repo.countActiveTeachers(tx, workspace.id),
      studentCount: await this.students.countActiveStudents(tx, workspace.id),
      branchCount:
        workspace.type === 'CENTER' ? await this.branches.countOpenBranches(tx, workspace.id) : 0,
    };
  }

  /** Tells the owner, in their language; a failed email does not undo the decision. */
  private async notify(owner: AccountInfo, decision: Decision, name: string, reason?: string) {
    const text = DECISION_TEXT[decision][owner.preferredLocale];
    const lines = [text.body(name)];
    if (reason) lines.push(`${text.reason}: ${reason}`);
    lines.push(this.env.APP_URL);
    await this.mail
      .send({ to: owner.email!, subject: `${text.subject} — Lernova`, text: lines.join('\n\n') })
      .catch((error: unknown) =>
        this.logger.error(`Decision email to ${owner.email} failed: ${String(error)}`),
      );
  }
}

function toAdminSummary(workspace: WorkspaceRow, owner?: AccountInfo): AdminWorkspaceSummary {
  return {
    id: workspace.id,
    type: workspace.type,
    name: workspace.name,
    slug: workspace.slug,
    status: workspace.status,
    owner: {
      id: workspace.ownerUserId,
      fullName: owner?.fullName ?? '',
      email: owner?.email ?? null,
      phone: owner?.phone ?? null,
    },
    contactPhone: workspace.contactPhone,
    governorate: (workspace.governorate as Governorate | null) ?? null,
    submittedAt: workspace.submittedAt.toISOString(),
    reviewedAt: workspace.reviewedAt?.toISOString() ?? null,
    rejectionReason: workspace.rejectionReason,
  };
}

const DECISION_TEXT: Record<
  Decision,
  Record<'ar' | 'en', { subject: string; body: (name: string) => string; reason: string }>
> = {
  approve: {
    ar: {
      subject: 'تم قبول طلبك',
      body: (n) => `تمت الموافقة على "${n}". يمكنك الآن تجهيز منصتك، وبدأت الفترة التجريبية.`,
      reason: 'ملاحظة',
    },
    en: {
      subject: 'Your application is approved',
      body: (n) =>
        `"${n}" is approved. You can now set up your platform; your free trial has started.`,
      reason: 'Note',
    },
  },
  reject: {
    ar: {
      subject: 'بخصوص طلبك',
      body: (n) => `لم تتم الموافقة على "${n}" حاليًا. يمكنك تعديل الطلب وإعادة إرساله.`,
      reason: 'السبب',
    },
    en: {
      subject: 'About your application',
      body: (n) => `"${n}" was not approved yet. You can edit the application and send it again.`,
      reason: 'Reason',
    },
  },
  suspend: {
    ar: {
      subject: 'تم إيقاف المنصة مؤقتًا',
      body: (n) => `تم إيقاف "${n}" مؤقتًا. تواصل مع الدعم لمزيد من التفاصيل.`,
      reason: 'السبب',
    },
    en: {
      subject: 'Your platform is suspended',
      body: (n) => `"${n}" has been suspended. Please contact support for details.`,
      reason: 'Reason',
    },
  },
  reactivate: {
    ar: {
      subject: 'تمت إعادة تفعيل المنصة',
      body: (n) => `تمت إعادة تفعيل "${n}".`,
      reason: 'ملاحظة',
    },
    en: {
      subject: 'Your platform is active again',
      body: (n) => `"${n}" is active again.`,
      reason: 'Note',
    },
  },
};
