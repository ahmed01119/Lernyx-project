import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AlertRuleSetting,
  type alertCloseSchema,
  type alertRulesSchema,
  FOLLOWUP_LIMITS,
  FOLLOWUP_PAGE_SIZE,
  type FollowupAlert,
  type FollowupContact,
  type followupContactSchema,
  type FollowupDetail,
  type FollowupPage,
  type followupQuerySchema,
  type FollowupStudent,
  type StudentAlertRule,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { AuditLogWriter } from '../../admin/infrastructure/audit-log.writer.js';
import { StudySignals } from '../../content/application/study-signals.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { actingMember, type ActingMember } from '../../workspaces/application/acting-member.js';
import { WorkspaceTeam } from '../../workspaces/application/workspace-team.js';
import type {
  FollowupContactRow,
  StudentAlertRow,
  StudentFollowupRow,
} from '../infrastructure/followup.schema.js';
import { FollowupRepository } from '../infrastructure/followup.repository.js';
import { AlertRules } from './alert-rules.js';

type Query = z.output<typeof followupQuerySchema>;
type ContactInput = z.output<typeof followupContactSchema>;
type CloseInput = z.output<typeof alertCloseSchema>;
type Names = Map<string, { fullName: string; phone: string | null; email: string | null }>;

/** Closed alerts shown in a student's history. */
const CLOSED_DAYS = 30;

/**
 * The team's follow-up list (M4.4a): students with open alerts or a call due, who follows each,
 * the calls written, and closing alerts. Runs in the workspace route's scope; the controller
 * checks `learning.alert.view` to read and `learning.followup.manage` to act.
 */
@Injectable()
export class FollowupService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: FollowupRepository,
    private readonly rules: AlertRules,
    private readonly study: StudySignals,
    private readonly accounts: AccountDirectory,
    private readonly team: WorkspaceTeam,
    private readonly audit: AuditLogWriter,
  ) {}

  async list(query: Query): Promise<FollowupPage> {
    const { workspaceId, userId } = actingMember();
    return this.database.transaction(async (tx) => {
      const { rows, total } = await this.repo.list(
        tx,
        {
          workspaceId,
          tab: query.tab,
          memberId: userId,
          rule: query.rule,
          courseId: query.courseId,
        },
        { limit: FOLLOWUP_PAGE_SIZE, offset: (query.page - 1) * FOLLOWUP_PAGE_SIZE },
      );
      return {
        data: (
          await this.students(
            tx,
            workspaceId,
            rows.map((r) => r.studentUserId),
            new Map(rows.map((r) => [r.studentUserId, r.followup])),
          )
        ).rows,
        total,
        page: query.page,
        pageSize: FOLLOWUP_PAGE_SIZE,
        counts: await this.repo.counts(tx, workspaceId, userId),
      };
    });
  }

  /** Courses named in open alerts, for the list's filter. */
  async courses(): Promise<{ id: string; title: string }[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction((tx) => this.repo.courses(tx, workspaceId));
  }

  async detail(studentId: string): Promise<FollowupDetail> {
    const { workspaceId } = actingMember();
    return this.database.transaction((tx) => this.detailIn(tx, workspaceId, studentId));
  }

  /**
   * The member follows the student up. Taking a student another member follows is for the
   * teacher only.
   */
  async take(studentId: string): Promise<FollowupDetail> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      const row = await this.locked(tx, member.workspaceId, studentId);
      if (row.holderUserId !== member.userId) {
        if (row.holderUserId && !(await this.isOwner(tx, member))) {
          throw new AppError('FOLLOWUP_TAKEN', HttpStatus.CONFLICT);
        }
        await this.repo.updateFollowup(tx, member.workspaceId, studentId, {
          holderUserId: member.userId,
          heldAt: new Date(),
        });
        await this.record(tx, 'learning.followup.take', studentId);
      }
      return this.detailIn(tx, member.workspaceId, studentId);
    });
  }

  /** Lets go of the student: their holder, or the teacher. */
  async release(studentId: string): Promise<FollowupDetail> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      const row = await this.locked(tx, member.workspaceId, studentId);
      if (row.holderUserId) {
        if (row.holderUserId !== member.userId && !(await this.isOwner(tx, member))) {
          throw new AppError('FOLLOWUP_TAKEN', HttpStatus.CONFLICT);
        }
        await this.repo.updateFollowup(tx, member.workspaceId, studentId, {
          holderUserId: null,
          heldAt: null,
        });
        await this.record(tx, 'learning.followup.release', studentId);
      }
      return this.detailIn(tx, member.workspaceId, studentId);
    });
  }

  /**
   * Writes down a call, a WhatsApp chat or a message. A student nobody follows becomes the
   * member's. The next call replaces the one set before; leaving it out clears it.
   */
  async contact(studentId: string, input: ContactInput): Promise<FollowupDetail> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      const row = await this.locked(tx, member.workspaceId, studentId);
      const contact = await this.repo.addContact(tx, {
        workspaceId: member.workspaceId,
        studentUserId: studentId,
        byUserId: member.userId,
        method: input.method,
        outcome: input.outcome,
        note: input.note,
        nextAt: input.nextAt ? new Date(input.nextAt) : null,
      });
      await this.repo.updateFollowup(tx, member.workspaceId, studentId, {
        ...(row.holderUserId ? {} : { holderUserId: member.userId, heldAt: new Date() }),
        nextAt: contact.nextAt,
        nextForUserId: contact.nextAt ? member.userId : null,
        nextToldAt: null,
        lastContactAt: contact.createdAt,
      });
      await this.record(tx, 'learning.followup.contact', studentId, {
        method: input.method,
        outcome: input.outcome,
      });
      return this.detailIn(tx, member.workspaceId, studentId);
    });
  }

  /** Closes some of the student's open alerts: dealt with, or set aside with a reason. */
  async close(studentId: string, input: CloseInput): Promise<FollowupDetail> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      await this.locked(tx, member.workspaceId, studentId);
      const closed = await this.repo.close(tx, member.workspaceId, studentId, input.alertIds, {
        status: input.as,
        userId: member.userId,
        reason: input.as === 'DISMISSED' ? input.reason : null,
      });
      if (closed.length > 0) {
        await this.record(tx, 'learning.alert.close', studentId, {
          as: input.as,
          rules: closed.map((a) => a.rule),
        });
      }
      return this.detailIn(tx, member.workspaceId, studentId);
    });
  }

  async ruleSettings(): Promise<AlertRuleSetting[]> {
    const { workspaceId } = actingMember();
    return this.database.transaction((tx) => this.rules.of(tx, workspaceId));
  }

  /** Saves every rule; the next morning works with them. */
  async saveRules(input: z.output<typeof alertRulesSchema>): Promise<AlertRuleSetting[]> {
    const member = actingMember();
    return this.database.transaction(async (tx) => {
      await this.repo.saveRules(tx, member.workspaceId, member.userId, input.rules);
      const rules = await this.rules.of(tx, member.workspaceId);
      await this.audit.record(tx, {
        action: 'learning.alert.rules',
        entityType: 'alert_rules',
        entityId: member.workspaceId,
        after: Object.fromEntries(
          rules.map((r) => [r.rule, r.enabled ? (r.value ?? true) : false]),
        ),
      });
      return rules;
    });
  }

  // Helpers

  /** The student's follow-up row, locked; 404 for a student who never had an alert here. */
  private async locked(
    tx: Tx,
    workspaceId: string,
    studentId: string,
  ): Promise<StudentFollowupRow> {
    const rows = await this.repo.followups(tx, workspaceId, [studentId]);
    if (!rows.has(studentId) && !(await this.repo.hasAny(tx, workspaceId, studentId))) {
      throw new AppError('FOLLOWUP_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    return this.repo.lockFollowup(tx, workspaceId, studentId);
  }

  private async isOwner(tx: Tx, member: ActingMember): Promise<boolean> {
    const holders = await this.team.holders(tx, 'learning.followup.manage');
    return holders.some((h) => h.userId === member.userId && h.isOwner);
  }

  private async detailIn(tx: Tx, workspaceId: string, studentId: string): Promise<FollowupDetail> {
    const followups = await this.repo.followups(tx, workspaceId, [studentId]);
    if (!followups.has(studentId) && !(await this.repo.hasAny(tx, workspaceId, studentId))) {
      throw new AppError('FOLLOWUP_NOT_FOUND', HttpStatus.NOT_FOUND);
    }
    const contacts = await this.repo.contactsOf(
      tx,
      workspaceId,
      studentId,
      FOLLOWUP_LIMITS.history,
    );
    const closed = await this.repo.closedOf(tx, workspaceId, studentId, CLOSED_DAYS);
    const { rows, names } = await this.students(tx, workspaceId, [studentId], followups, [
      ...contacts.map((c) => c.byUserId),
      ...closed.map((a) => a.closedByUserId),
    ]);
    return {
      ...rows[0],
      contacts: contacts.map((c) => contactView(c, names)),
      closed: closed.map((a) => alertView(a, names)),
    };
  }

  /** The list's rows for these students, in this order. */
  private async students(
    tx: Tx,
    workspaceId: string,
    ids: string[],
    followups: Map<string, StudentFollowupRow | null>,
    others: (string | null)[] = [],
  ): Promise<{ rows: FollowupStudent[]; names: Names }> {
    const alerts = await this.repo.openOf(tx, workspaceId, ids);
    const lastContacts = await this.repo.lastContacts(tx, workspaceId, ids);
    const watched = await this.study.lastWatched(tx, ids);
    const names: Names = await this.accounts.findMany(
      tx,
      [
        ...ids,
        ...[...followups.values()].map((f) => f?.holderUserId ?? null),
        ...[...lastContacts.values()].map((c) => c.byUserId),
        ...others,
      ].filter((id): id is string => !!id),
    );
    const rows = ids.map((id): FollowupStudent => {
      const f = followups.get(id) ?? null;
      const last = lastContacts.get(id);
      const who = names.get(id);
      return {
        student: {
          id,
          name: who?.fullName ?? '',
          phone: who?.phone ?? null,
          email: who?.email ?? null,
        },
        alerts: alerts.filter((a) => a.studentUserId === id).map((a) => alertView(a, names)),
        lastWatchedAt: watched.get(id)?.toISOString() ?? null,
        holder: f?.holderUserId ? person(f.holderUserId, names) : null,
        nextAt: f?.nextAt?.toISOString() ?? null,
        lastContact: last ? contactView(last, names) : null,
      };
    });
    return { rows, names };
  }

  private record(
    tx: Tx,
    action: string,
    studentId: string,
    after?: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record(tx, { action, entityType: 'student', entityId: studentId, after });
  }
}

function person(id: string, names: Names): { id: string; name: string } {
  return { id, name: names.get(id)?.fullName ?? '' };
}

function alertView(a: StudentAlertRow, names: Names): FollowupAlert {
  return {
    id: a.id,
    rule: a.rule as StudentAlertRule,
    status: a.status,
    course: a.courseId ? { id: a.courseId, title: a.courseTitle ?? '' } : null,
    itemId: a.targetId,
    details: a.details,
    openedAt: a.openedAt.toISOString(),
    closedAt: a.closedAt?.toISOString() ?? null,
    closedBy: a.closedByUserId ? person(a.closedByUserId, names) : null,
    reason: a.reason,
  };
}

function contactView(c: FollowupContactRow, names: Names): FollowupContact {
  return {
    id: c.id,
    method: c.method,
    outcome: c.outcome,
    note: c.note,
    nextAt: c.nextAt?.toISOString() ?? null,
    by: person(c.byUserId, names),
    at: c.createdAt.toISOString(),
  };
}
