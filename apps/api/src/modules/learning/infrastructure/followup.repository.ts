import { Injectable } from '@nestjs/common';
import type { AlertRule, FollowupTab, StudentAlertRule } from '@edu/shared';
import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import type { AlertCase } from '../domain/alerts.js';
import {
  type AlertRuleRow,
  alertRules,
  followupContacts,
  type FollowupContactRow,
  type StudentAlertRow,
  studentAlerts,
  type StudentFollowupRow,
  studentFollowups,
} from './followup.schema.js';

export interface ListFilter {
  workspaceId: string;
  tab: FollowupTab;
  memberId: string;
  rule?: StudentAlertRule;
  courseId?: string;
}

export interface ListedStudent {
  studentUserId: string;
  followup: StudentFollowupRow | null;
}

/**
 * Alert rules, alerts, who follows whom, and calls (M4.4a). Team queries name the workspace as
 * well as relying on RLS; the worker's queries run in one workspace's scope.
 */
@Injectable()
export class FollowupRepository {
  // Rules

  rules(tx: Tx, workspaceId: string): Promise<AlertRuleRow[]> {
    return tx.select().from(alertRules).where(eq(alertRules.workspaceId, workspaceId));
  }

  /** Rules of these workspaces, across the platform (the worker's scope). */
  rulesOf(tx: Tx, workspaceIds: string[], rule: AlertRule): Promise<AlertRuleRow[]> {
    if (workspaceIds.length === 0) return Promise.resolve([]);
    return tx
      .select()
      .from(alertRules)
      .where(and(inArray(alertRules.workspaceId, workspaceIds), eq(alertRules.rule, rule)));
  }

  async saveRules(
    tx: Tx,
    workspaceId: string,
    userId: string,
    rules: { rule: AlertRule; enabled: boolean; value: number | null }[],
  ): Promise<void> {
    await tx
      .insert(alertRules)
      .values(rules.map((r) => ({ workspaceId, updatedByUserId: userId, ...r })))
      .onConflictDoUpdate({
        target: [alertRules.workspaceId, alertRules.rule],
        set: {
          enabled: sql`excluded.enabled`,
          value: sql`excluded.value`,
          updatedByUserId: sql`excluded.updated_by_user_id`,
        },
      });
  }

  // Alerts: the morning's work

  /** Workspaces with open alerts, across the platform (the worker's scope). */
  async workspacesWithOpen(tx: Tx): Promise<string[]> {
    const rows = await tx
      .selectDistinct({ id: studentAlerts.workspaceId })
      .from(studentAlerts)
      .where(eq(studentAlerts.status, 'OPEN'));
    return rows.map((r) => r.id);
  }

  /** Open alerts, and alerts a member closed while their cause lasts. */
  kept(tx: Tx, workspaceId: string) {
    return tx
      .select({
        id: studentAlerts.id,
        studentUserId: studentAlerts.studentUserId,
        key: studentAlerts.key,
        open: sql<boolean>`${studentAlerts.status} = 'OPEN'`,
      })
      .from(studentAlerts)
      .where(
        and(
          eq(studentAlerts.workspaceId, workspaceId),
          sql`(${studentAlerts.status} = 'OPEN' or not ${studentAlerts.causeGone})`,
        ),
      );
  }

  async openAlerts(tx: Tx, workspaceId: string, cases: AlertCase[]): Promise<void> {
    for (let i = 0; i < cases.length; i += 500) {
      await tx
        .insert(studentAlerts)
        .values(
          cases.slice(i, i + 500).map((c) => ({
            workspaceId,
            studentUserId: c.studentUserId,
            rule: c.rule,
            key: c.key,
            courseId: c.courseId,
            courseTitle: c.courseTitle,
            targetId: c.targetId,
            details: c.details,
          })),
        )
        .onConflictDoNothing();
    }
  }

  async refresh(tx: Tx, id: string, found: AlertCase): Promise<void> {
    await tx
      .update(studentAlerts)
      .set({ details: found.details, courseTitle: found.courseTitle, seenAt: sql`now()` })
      .where(eq(studentAlerts.id, id));
  }

  async resolveByCause(tx: Tx, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx
      .update(studentAlerts)
      .set({ status: 'RESOLVED', closedAt: sql`now()`, causeGone: true })
      .where(and(inArray(studentAlerts.id, ids), eq(studentAlerts.status, 'OPEN')));
  }

  async markGone(tx: Tx, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx.update(studentAlerts).set({ causeGone: true }).where(inArray(studentAlerts.id, ids));
  }

  // Alerts: the team

  /** Open alerts of these students, newest first. */
  openOf(tx: Tx, workspaceId: string, studentIds: string[]): Promise<StudentAlertRow[]> {
    if (studentIds.length === 0) return Promise.resolve([]);
    return tx
      .select()
      .from(studentAlerts)
      .where(
        and(
          eq(studentAlerts.workspaceId, workspaceId),
          inArray(studentAlerts.studentUserId, studentIds),
          eq(studentAlerts.status, 'OPEN'),
        ),
      )
      .orderBy(desc(studentAlerts.openedAt), desc(studentAlerts.id));
  }

  /** A student's alerts closed in the last days, newest first. */
  closedOf(tx: Tx, workspaceId: string, studentId: string, days: number) {
    return tx
      .select()
      .from(studentAlerts)
      .where(
        and(
          eq(studentAlerts.workspaceId, workspaceId),
          eq(studentAlerts.studentUserId, studentId),
          ne(studentAlerts.status, 'OPEN'),
          gt(studentAlerts.closedAt, sql`now() - make_interval(days => ${days})`),
        ),
      )
      .orderBy(desc(studentAlerts.closedAt))
      .limit(30);
  }

  async hasAny(tx: Tx, workspaceId: string, studentId: string): Promise<boolean> {
    const [row] = await tx
      .select({ id: studentAlerts.id })
      .from(studentAlerts)
      .where(
        and(eq(studentAlerts.workspaceId, workspaceId), eq(studentAlerts.studentUserId, studentId)),
      )
      .limit(1);
    return !!row;
  }

  /** Closes the student's open alerts among `ids`; returns those closed. */
  async close(
    tx: Tx,
    workspaceId: string,
    studentId: string,
    ids: string[],
    change: { status: 'RESOLVED' | 'DISMISSED'; userId: string; reason: string | null },
  ): Promise<StudentAlertRow[]> {
    return tx
      .update(studentAlerts)
      .set({
        status: change.status,
        closedAt: sql`now()`,
        closedByUserId: change.userId,
        reason: change.reason,
      })
      .where(
        and(
          eq(studentAlerts.workspaceId, workspaceId),
          eq(studentAlerts.studentUserId, studentId),
          inArray(studentAlerts.id, ids),
          eq(studentAlerts.status, 'OPEN'),
        ),
      )
      .returning();
  }

  /** Courses named in open alerts, for the list's filter. */
  courses(tx: Tx, workspaceId: string) {
    return tx
      .selectDistinctOn([studentAlerts.courseId], {
        id: sql<string>`${studentAlerts.courseId}`,
        title: sql<string>`${studentAlerts.courseTitle}`,
      })
      .from(studentAlerts)
      .where(
        and(
          eq(studentAlerts.workspaceId, workspaceId),
          eq(studentAlerts.status, 'OPEN'),
          isNotNull(studentAlerts.courseId),
        ),
      )
      .orderBy(studentAlerts.courseId, desc(studentAlerts.seenAt));
  }

  // The list

  /**
   * Students to follow up: those with open alerts, and those whose next call is due. Calls due
   * come first, then students with no call set (newest alert first), then calls set for later.
   */
  async list(
    tx: Tx,
    filter: ListFilter,
    page: { limit: number; offset: number },
  ): Promise<{ rows: ListedStudent[]; total: number }> {
    const ws = filter.workspaceId;
    const alertMatch = sql`a.workspace_id = ${ws} and a.status = 'OPEN'
      ${filter.rule ? sql`and a.rule = ${filter.rule}` : sql``}
      ${filter.courseId ? sql`and a.course_id = ${filter.courseId}` : sql``}`;
    const dueToo = !filter.rule && !filter.courseId;
    const tabMatch =
      filter.tab === 'MINE'
        ? sql`and f.holder_user_id = ${filter.memberId}`
        : filter.tab === 'DUE'
          ? sql`and f.next_at <= now()`
          : sql``;
    const result = await tx.execute<{ student: string; total: number | string }>(sql`
      with students as (
        select a.student_user_id as id, max(a.opened_at) as newest
        from student_alerts a where ${alertMatch}
        group by a.student_user_id
        ${
          dueToo
            ? sql`union all
          select f.student_user_id, null::timestamptz from student_followups f
          where f.workspace_id = ${ws} and f.next_at <= now()
            and not exists (
              select 1 from student_alerts a
              where a.workspace_id = ${ws} and a.student_user_id = f.student_user_id
                and a.status = 'OPEN'
            )`
            : sql``
        }
      )
      select s.id as student, count(*) over () as total
      from students s
      left join student_followups f on f.workspace_id = ${ws} and f.student_user_id = s.id
      where true ${tabMatch}
      order by
        case when f.next_at <= now() then 0 when f.next_at is null then 1 else 2 end,
        case when f.next_at is not null then f.next_at end asc,
        s.newest desc nulls last,
        s.id
      limit ${page.limit} offset ${page.offset}`);
    const ids = result.rows.map((r) => r.student);
    const followups = await this.followups(tx, ws, ids);
    return {
      rows: ids.map((id) => ({ studentUserId: id, followup: followups.get(id) ?? null })),
      total: Number(result.rows[0]?.total ?? 0),
    };
  }

  /** How many students each tab holds, without the rule and course filters. */
  async counts(
    tx: Tx,
    workspaceId: string,
    memberId: string,
  ): Promise<Record<FollowupTab, number>> {
    const result = await tx.execute<{
      all: number | string;
      mine: number | string;
      due: number | string;
    }>(sql`
      with students as (
        select distinct a.student_user_id as id from student_alerts a
        where a.workspace_id = ${workspaceId} and a.status = 'OPEN'
        union
        select f.student_user_id from student_followups f
        where f.workspace_id = ${workspaceId} and f.next_at <= now()
      )
      select count(*) as all,
        count(*) filter (where f.holder_user_id = ${memberId}) as mine,
        count(*) filter (where f.next_at <= now()) as due
      from students s
      left join student_followups f on f.workspace_id = ${workspaceId} and f.student_user_id = s.id`);
    const r = result.rows[0];
    return { ALL: Number(r?.all ?? 0), MINE: Number(r?.mine ?? 0), DUE: Number(r?.due ?? 0) };
  }

  // Who follows whom

  async followups(
    tx: Tx,
    workspaceId: string,
    studentIds: string[],
  ): Promise<Map<string, StudentFollowupRow>> {
    if (studentIds.length === 0) return new Map();
    const rows = await tx
      .select()
      .from(studentFollowups)
      .where(
        and(
          eq(studentFollowups.workspaceId, workspaceId),
          inArray(studentFollowups.studentUserId, studentIds),
        ),
      );
    return new Map(rows.map((r) => [r.studentUserId, r]));
  }

  /** The student's row, made if missing, locked until the end of the transaction. */
  async lockFollowup(tx: Tx, workspaceId: string, studentId: string): Promise<StudentFollowupRow> {
    await tx
      .insert(studentFollowups)
      .values({ workspaceId, studentUserId: studentId })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(studentFollowups)
      .where(
        and(
          eq(studentFollowups.workspaceId, workspaceId),
          eq(studentFollowups.studentUserId, studentId),
        ),
      )
      .for('update');
    return row;
  }

  async updateFollowup(
    tx: Tx,
    workspaceId: string,
    studentId: string,
    change: Partial<
      Pick<
        StudentFollowupRow,
        'holderUserId' | 'heldAt' | 'nextAt' | 'nextForUserId' | 'nextToldAt' | 'lastContactAt'
      >
    >,
  ): Promise<void> {
    await tx
      .update(studentFollowups)
      .set(change)
      .where(
        and(
          eq(studentFollowups.workspaceId, workspaceId),
          eq(studentFollowups.studentUserId, studentId),
        ),
      );
  }

  /** Calls now due nobody was told about, across the platform (the worker's scope). */
  dueUntold(tx: Tx, limit: number) {
    return tx
      .select()
      .from(studentFollowups)
      .where(
        and(
          isNotNull(studentFollowups.nextAt),
          lte(studentFollowups.nextAt, sql`now()`),
          isNull(studentFollowups.nextToldAt),
        ),
      )
      .orderBy(studentFollowups.nextAt)
      .limit(limit);
  }

  async markTold(tx: Tx, rows: { workspaceId: string; studentUserId: string }[]): Promise<void> {
    for (const r of rows) {
      await this.updateFollowup(tx, r.workspaceId, r.studentUserId, { nextToldAt: new Date() });
    }
  }

  // Calls

  async addContact(
    tx: Tx,
    data: Pick<
      FollowupContactRow,
      'workspaceId' | 'studentUserId' | 'byUserId' | 'method' | 'outcome' | 'note' | 'nextAt'
    >,
  ): Promise<FollowupContactRow> {
    const [row] = await tx.insert(followupContacts).values(data).returning();
    return row;
  }

  contactsOf(tx: Tx, workspaceId: string, studentId: string, limit: number) {
    return tx
      .select()
      .from(followupContacts)
      .where(
        and(
          eq(followupContacts.workspaceId, workspaceId),
          eq(followupContacts.studentUserId, studentId),
        ),
      )
      .orderBy(desc(followupContacts.createdAt), desc(followupContacts.id))
      .limit(limit);
  }

  /** The last call of each student. */
  async lastContacts(
    tx: Tx,
    workspaceId: string,
    studentIds: string[],
  ): Promise<Map<string, FollowupContactRow>> {
    if (studentIds.length === 0) return new Map();
    const rows = await tx
      .selectDistinctOn([followupContacts.studentUserId])
      .from(followupContacts)
      .where(
        and(
          eq(followupContacts.workspaceId, workspaceId),
          inArray(followupContacts.studentUserId, studentIds),
        ),
      )
      .orderBy(
        followupContacts.studentUserId,
        desc(followupContacts.createdAt),
        desc(followupContacts.id),
      );
    return new Map(rows.map((r) => [r.studentUserId, r]));
  }
}
