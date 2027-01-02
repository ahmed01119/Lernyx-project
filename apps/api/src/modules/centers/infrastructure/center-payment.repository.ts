import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  branches,
  centerDues,
  centerReceipts,
  groupSessions,
  studyGroups,
  type CenterDueRow,
  type CenterReceiptRow,
} from './centers.schema.js';

/** Whose dues to bring up to date: some students, or everyone in a group. */
export type DueScope = { studentIds: string[] } | { groupId: string };

export type DueWithGroup = CenterDueRow & { groupName: string; sessionAt: Date | null };
export type ReceiptWithBranch = CenterReceiptRow & { branchName: string | null };

const uuids = (ids: string[]) => sql`${`{${ids.join(',')}}`}::uuid[]`;

/** Dues and receipts at a center's desk (M5.8, D129). */
@Injectable()
export class CenterPaymentRepository {
  /**
   * Makes the dues that have fallen due and are not made yet, and drops session dues whose mark
   * no longer counts. Each due is made once (unique indexes), at the group's price then, so this
   * may run as often as it is read.
   */
  async sync(tx: Tx, workspaceId: string, scope: DueScope): Promise<void> {
    if ('studentIds' in scope && !scope.studentIds.length) return;
    const whose = (alias: string): SQL =>
      'studentIds' in scope
        ? sql`${sql.raw(alias)}.student_id = any(${uuids(scope.studentIds)})`
        : sql`${sql.raw(alias)}.group_id = ${scope.groupId}`;

    // A whole month for each month of a place in a monthly group, up to this one; the month a
    // student moved in is not asked twice when the group they left already asked it.
    await tx.execute(sql`
      insert into center_dues
        (workspace_id, student_id, group_id, enrollment_id, kind, month, due_on, amount_piasters)
      select e.workspace_id, e.student_id, e.group_id, e.id, 'MONTH', m.month::date,
             m.month at time zone 'Africa/Cairo', g.price_piasters
      from group_enrollments e
      join study_groups g on g.id = e.group_id
      cross join lateral generate_series(
        date_trunc('month', e.started_at at time zone 'Africa/Cairo'),
        date_trunc('month', least(coalesce(e.ended_at, now()), now()) at time zone 'Africa/Cairo'),
        interval '1 month') as m(month)
      where e.workspace_id = ${workspaceId} and ${whose('e')}
        and g.payment_type = 'MONTHLY' and g.price_piasters is not null
        and e.started_at <= now()
        and not exists (
          select 1 from group_enrollments o
          join center_dues d on d.enrollment_id = o.id and d.month = m.month::date
          where o.student_id = e.student_id and o.end_reason = 'TRANSFER'
            and o.transferred_to_group_id = e.group_id)
      on conflict do nothing`);

    // Each session attended, present or late, in a per-session group; never a cancelled one.
    await tx.execute(sql`
      insert into center_dues
        (workspace_id, student_id, group_id, enrollment_id, kind, session_id, due_on, amount_piasters)
      select a.workspace_id, a.student_id, s.group_id, e.id, 'SESSION', s.id, s.starts_at,
             g.price_piasters
      from attendance_records a
      join group_sessions s on s.id = a.session_id
      join study_groups g on g.id = s.group_id
      join lateral (
        select p.id from group_enrollments p
        where p.student_id = a.student_id and p.group_id = s.group_id and p.started_at <= s.ends_at
        order by p.started_at desc limit 1) e on true
      where a.workspace_id = ${workspaceId} and ${'studentIds' in scope ? whose('a') : sql`s.group_id = ${scope.groupId}`}
        and a.status in ('PRESENT', 'LATE') and s.cancelled_at is null
        and g.payment_type = 'PER_SESSION' and g.price_piasters is not null
      on conflict do nothing`);

    // A mark changed to absent, or a session cancelled after: its due goes, and what paid it
    // pays the next one.
    await tx.execute(sql`
      delete from center_dues d
      where d.workspace_id = ${workspaceId} and ${whose('d')} and d.kind = 'SESSION'
        and not exists (
          select 1 from attendance_records a
          join group_sessions s on s.id = a.session_id
          where a.session_id = d.session_id and a.student_id = d.student_id
            and a.status in ('PRESENT', 'LATE') and s.cancelled_at is null)`);
  }

  /** Every due of these students, oldest first, with its group's name. */
  async dues(tx: Tx, studentIds: string[]): Promise<DueWithGroup[]> {
    if (!studentIds.length) return [];
    return tx
      .select({
        due: centerDues,
        groupName: studyGroups.name,
        sessionAt: groupSessions.startsAt,
      })
      .from(centerDues)
      .innerJoin(studyGroups, eq(studyGroups.id, centerDues.groupId))
      .leftJoin(groupSessions, eq(groupSessions.id, centerDues.sessionId))
      .where(inArray(centerDues.studentId, studentIds))
      .orderBy(asc(centerDues.dueOn), asc(centerDues.createdAt))
      .then((rows) =>
        rows.map((r) => ({ ...r.due, groupName: r.groupName, sessionAt: r.sessionAt })),
      );
  }

  /** What each student paid, in receipts not voided. */
  async paid(tx: Tx, studentIds: string[]): Promise<Map<string, number>> {
    if (!studentIds.length) return new Map();
    const rows = await tx
      .select({
        studentId: centerReceipts.studentId,
        total: sql<number>`coalesce(sum(${centerReceipts.amountPiasters}), 0)::int`,
      })
      .from(centerReceipts)
      .where(and(inArray(centerReceipts.studentId, studentIds), isNull(centerReceipts.voidedAt)))
      .groupBy(centerReceipts.studentId);
    return new Map(rows.map((r) => [r.studentId, Number(r.total)]));
  }

  async receipts(tx: Tx, studentId: string, limit: number): Promise<ReceiptWithBranch[]> {
    const rows = await tx
      .select({ receipt: centerReceipts, branchName: branches.name })
      .from(centerReceipts)
      .leftJoin(branches, eq(branches.id, centerReceipts.branchId))
      .where(eq(centerReceipts.studentId, studentId))
      .orderBy(desc(centerReceipts.number))
      .limit(limit);
    return rows.map((r) => ({ ...r.receipt, branchName: r.branchName }));
  }

  async receipt(tx: Tx, id: string): Promise<ReceiptWithBranch | undefined> {
    const [row] = await tx
      .select({ receipt: centerReceipts, branchName: branches.name })
      .from(centerReceipts)
      .leftJoin(branches, eq(branches.id, centerReceipts.branchId))
      .where(eq(centerReceipts.id, id));
    return row && { ...row.receipt, branchName: row.branchName };
  }

  /** Numbers are handed out one at a time in a center, so two desks never write the same one. */
  async insertReceipt(
    tx: Tx,
    data: Pick<
      CenterReceiptRow,
      | 'workspaceId'
      | 'studentId'
      | 'amountPiasters'
      | 'method'
      | 'note'
      | 'branchId'
      | 'collectedByUserId'
    >,
  ): Promise<CenterReceiptRow> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${'receipt-number:' + data.workspaceId}, 0))`,
    );
    const [row] = await tx
      .insert(centerReceipts)
      .values({
        ...data,
        number: sql`(select coalesce(max(${centerReceipts.number}), 0) + 1
          from ${centerReceipts} where ${centerReceipts.workspaceId} = ${data.workspaceId})`,
      })
      .returning();
    return row;
  }

  async voidReceipt(tx: Tx, id: string, userId: string, reason: string): Promise<void> {
    await tx
      .update(centerReceipts)
      .set({ voidedAt: new Date(), voidedByUserId: userId, voidReason: reason })
      .where(eq(centerReceipts.id, id));
  }

  async due(tx: Tx, id: string): Promise<CenterDueRow | undefined> {
    const [row] = await tx.select().from(centerDues).where(eq(centerDues.id, id));
    return row;
  }

  async discount(
    tx: Tx,
    id: string,
    amountPiasters: number,
    reason: string | null,
    userId: string,
  ): Promise<void> {
    await tx
      .update(centerDues)
      .set({
        discountPiasters: amountPiasters,
        discountReason: amountPiasters ? reason : null,
        discountedByUserId: amountPiasters ? userId : null,
      })
      .where(eq(centerDues.id, id));
  }

  /** The students in a group now, for its page. */
  async studentsOf(tx: Tx, groupId: string): Promise<string[]> {
    const rows = await tx.execute<{ student_id: string }>(sql`
      select student_id from group_enrollments where group_id = ${groupId} and status = 'ACTIVE'`);
    return rows.rows.map((r) => r.student_id);
  }
}
