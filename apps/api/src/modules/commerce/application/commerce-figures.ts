import { Injectable } from '@nestjs/common';
import type { ReportBucket, ReportPoint, SaleSource, SaleTarget } from '@edu/shared';
import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { bucketOf, type Period, periodBounds as bounds } from '../../../database/period.js';

export type { Period };

const cairoToday = sql`(now() at time zone 'Africa/Cairo')::date`;
const current = sql`g.revoked_at is null and (g.ends_on is null or g.ends_on >= ${cairoToday})`;

export interface CourseHolders {
  courseId: string;
  title: string;
  studentIds: string[];
}

export interface SaleRow {
  source: SaleSource;
  kind: SaleTarget['kind'];
  targetId: string;
  title: string;
  count: number;
  piasters: number;
}

/**
 * Numbers about students and sales for the teacher's reports (M4.5a, D95), for the other modules
 * (section 7.1). Runs in the caller's transaction, scoped to the workspace.
 */
@Injectable()
export class CommerceFigures {
  /** Courses with their holders now (courses nobody holds are left out). */
  async holdersByCourse(tx: Tx, courseId?: string): Promise<CourseHolders[]> {
    const result = await tx.execute<{ course: string; title: string; students: string[] }>(sql`
      select c.id as course, c.title, array_agg(distinct g.student_user_id) as students
      from access_grants g join courses c on c.id = g.course_id
      where g.kind = 'COURSE' and ${current}
        ${courseId ? sql`and g.course_id = ${courseId}` : sql``}
      group by c.id, c.title
      order by c.title`);
    return result.rows.map((r) => ({ courseId: r.course, title: r.title, studentIds: r.students }));
  }

  /**
   * Students holding something now, by name later: what they hold, and their last day (null when
   * one of them has none). For the students sheet (M4.5a).
   */
  async studentList(
    tx: Tx,
    limit: number,
    courseId?: string,
  ): Promise<
    { studentId: string; titles: string[]; courseIds: string[]; endsOn: string | null }[]
  > {
    const result = await tx.execute<{
      student: string;
      titles: string[];
      courses: (string | null)[];
      forever: boolean;
      ends_on: string | null;
    }>(sql`
      select g.student_user_id as student,
        array_agg(coalesce(c.title, b.title) order by g.created_at) as titles,
        array_agg(g.course_id) as courses,
        bool_or(g.ends_on is null) as forever,
        max(g.ends_on)::text as ends_on
      from access_grants g
      left join courses c on c.id = g.course_id
      left join books b on b.id = g.book_id
      where ${current}
        ${courseId ? sql`and g.student_user_id in (select g2.student_user_id from access_grants g2 where g2.course_id = ${courseId} and g2.revoked_at is null and (g2.ends_on is null or g2.ends_on >= ${cairoToday}))` : sql``}
      group by g.student_user_id
      limit ${limit}`);
    return result.rows.map((r) => ({
      studentId: r.student,
      titles: r.titles,
      courseIds: r.courses.filter((c): c is string => !!c),
      endsOn: r.forever ? null : r.ends_on,
    }));
  }

  /** Per course: students given it in the period, and those whose access ended in it. */
  async courseMoves(
    tx: Tx,
    p: Period,
    courseId?: string,
  ): Promise<Map<string, { title: string; added: number; ended: number }>> {
    const { start, end } = bounds(p);
    const result = await tx.execute<{
      course: string;
      title: string;
      added: number | string;
      ended: number | string;
    }>(sql`
      select c.id as course, c.title,
        count(distinct g.student_user_id) filter (
          where g.created_at >= ${start} and g.created_at < ${end}) as added,
        count(distinct g.student_user_id) filter (
          where g.ends_on >= ${p.from}::date and g.ends_on <= ${p.to}::date
            and g.ends_on < ${cairoToday}) as ended
      from access_grants g join courses c on c.id = g.course_id
      where g.kind = 'COURSE' and g.revoked_at is null
        ${courseId ? sql`and g.course_id = ${courseId}` : sql``}
      group by c.id, c.title`);
    return new Map(
      result.rows.map((r) => [
        r.course,
        { title: r.title, added: Number(r.added), ended: Number(r.ended) },
      ]),
    );
  }

  /**
   * Students holding anything now; students first given something here in the period, in all
   * and per day or month.
   */
  async newStudents(
    tx: Tx,
    p: Period,
    bucket: ReportBucket,
    courseId?: string,
  ): Promise<{ holders: number; added: number; series: ReportPoint[] }> {
    const { start, end } = bounds(p);
    const only = courseId ? sql`and g.course_id = ${courseId}` : sql``;
    const holders = await tx.execute<{ n: number | string }>(sql`
      select count(distinct g.student_user_id) as n from access_grants g where ${current} ${only}`);
    const series = await tx.execute<{ at: string; n: number | string }>(sql`
      with firsts as (
        select g.student_user_id, min(g.created_at) as first_at
        from access_grants g where g.revoked_at is null ${only}
        group by g.student_user_id
      )
      select ${bucketOf(sql`first_at`, bucket)} as at, count(*) as n from firsts
      where first_at >= ${start} and first_at < ${end}
      group by 1 order by 1`);
    const points = series.rows.map((r) => ({ at: r.at, value: Number(r.n) }));
    return {
      holders: Number(holders.rows[0]?.n ?? 0),
      added: points.reduce((n, x) => n + x.value, 0),
      series: points,
    };
  }

  /**
   * Sales in the period, per source and course or book: receipts approved (the money sent),
   * codes used and access given by hand (worth at the current price, when there is one).
   */
  async sales(tx: Tx, p: Period, courseId?: string): Promise<SaleRow[]> {
    const rows = await this.saleRows(tx, p, courseId, sql`s.source, s.kind, s.target`);
    return rows.map((r) => ({
      source: r.source as SaleSource,
      kind: r.kind as SaleTarget['kind'],
      targetId: r.target,
      title: r.title ?? '',
      count: Number(r.n),
      piasters: Number(r.piasters),
    }));
  }

  /**
   * Each workspace's holders now and students first given something there in the period
   * (M4.5c-1, Super Admin scope).
   */
  async holdersByWorkspace(
    tx: Tx,
    p: Period,
  ): Promise<Map<string, { holders: number; added: number }>> {
    const { start, end } = bounds(p);
    const result = await tx.execute<{
      workspace_id: string;
      holders: number | string;
      added: number | string;
    }>(sql`
      with firsts as (
        select g.workspace_id, g.student_user_id, min(g.created_at) as first_at,
          bool_or(${current}) as holds
        from access_grants g where g.revoked_at is null
        group by g.workspace_id, g.student_user_id
      )
      select workspace_id,
        count(*) filter (where holds) as holders,
        count(*) filter (where first_at >= ${start} and first_at < ${end}) as added
      from firsts group by workspace_id`);
    return new Map(
      result.rows.map((r) => [
        r.workspace_id,
        { holders: Number(r.holders), added: Number(r.added) },
      ]),
    );
  }

  /** Transfers waiting for the team's review, and when the oldest was sent (M4.5b-1). */
  async pendingTransfers(tx: Tx): Promise<{ count: number; since: Date | null }> {
    const result = await tx.execute<{ n: number | string; since: string | Date | null }>(sql`
      select count(*) as n, min(created_at) as since
      from payment_requests where state = 'PENDING'`);
    const r = result.rows[0];
    return { count: Number(r?.n ?? 0), since: r?.since ? new Date(r.since) : null };
  }

  /** Receipts' money and codes' worth together, per day or month. */
  async salesSeries(
    tx: Tx,
    p: Period,
    bucket: ReportBucket,
    courseId?: string,
  ): Promise<ReportPoint[]> {
    const { start, end } = bounds(p);
    const result = await tx.execute<{ at: string; piasters: number | string }>(sql`
      with s as (${this.saleUnion(start, end, courseId)})
      select ${bucketOf(sql`s.at`, bucket)} as at, sum(s.piasters) as piasters from s
      where s.source <> 'MANUAL'
      group by 1 order by 1`);
    return result.rows.map((r) => ({ at: r.at, value: Number(r.piasters) }));
  }

  /** Approved transfers' money per day or month (M4.5c-2, platform totals). */
  async receiptSeries(tx: Tx, p: Period, bucket: ReportBucket): Promise<ReportPoint[]> {
    const { start, end } = bounds(p);
    const result = await tx.execute<{ at: string; piasters: number | string }>(sql`
      select ${bucketOf(sql`reviewed_at`, bucket)} as at, sum(price_piasters) as piasters
      from payment_requests
      where state = 'APPROVED' and reviewed_at >= ${start} and reviewed_at < ${end}
      group by 1 order by 1`);
    return result.rows.map((r) => ({ at: r.at, value: Number(r.piasters) }));
  }

  /** One row per sale in the period, newest first, for the Excel sheet. */
  async saleList(
    tx: Tx,
    p: Period,
    limit: number,
    courseId?: string,
  ): Promise<
    {
      at: Date;
      source: SaleSource;
      kind: SaleTarget['kind'];
      title: string;
      studentId: string;
      piasters: number;
    }[]
  > {
    const { start, end } = bounds(p);
    const result = await tx.execute<{
      at: Date | string;
      source: string;
      kind: string;
      title: string | null;
      student: string;
      piasters: number | string;
    }>(sql`
      with s as (${this.saleUnion(start, end, courseId)})
      select s.at, s.source, s.kind, coalesce(c.title, b.title, bu.title) as title, s.student, s.piasters
      from s
      left join courses c on s.kind = 'COURSE' and c.id = s.target
      left join books b on s.kind = 'BOOK' and b.id = s.target
      left join bundles bu on s.kind = 'BUNDLE' and bu.id = s.target
      order by s.at desc limit ${limit}`);
    return result.rows.map((r) => ({
      at: new Date(r.at),
      source: r.source as SaleSource,
      kind: r.kind as SaleTarget['kind'],
      title: r.title ?? '',
      studentId: r.student,
      piasters: Number(r.piasters),
    }));
  }

  private async saleRows(tx: Tx, p: Period, courseId: string | undefined, by: SQL) {
    const { start, end } = bounds(p);
    const result = await tx.execute<{
      source: string;
      kind: string;
      target: string;
      title: string | null;
      n: number | string;
      piasters: number | string;
    }>(sql`
      with s as (${this.saleUnion(start, end, courseId)})
      select s.source, s.kind, s.target, min(coalesce(c.title, b.title, bu.title)) as title,
        count(*) as n, sum(s.piasters) as piasters
      from s
      left join courses c on s.kind = 'COURSE' and c.id = s.target
      left join books b on s.kind = 'BOOK' and b.id = s.target
      left join bundles bu on s.kind = 'BUNDLE' and bu.id = s.target
      group by ${by}`);
    return result.rows;
  }

  /**
   * Every sale in the period: when, how, what, who and how much. A bundle (M8.2) is one sale; its
   * money belongs to no single course, so it is left out when one course is asked about.
   */
  private saleUnion(start: SQL, end: SQL, courseId?: string): SQL {
    const course = (column: SQL) => (courseId ? sql`and ${column} = ${courseId}` : sql``);
    return sql`
      select 'RECEIPT' as source, r.kind::text as kind, coalesce(r.course_id, r.book_id, r.bundle_id) as target,
        r.student_user_id as student, r.price_piasters::bigint as piasters, r.reviewed_at as at
      from payment_requests r
      where r.state = 'APPROVED' and r.reviewed_at >= ${start} and r.reviewed_at < ${end}
        ${course(sql`r.course_id`)}
      union all
      select 'CODE', b.kind::text, coalesce(b.course_id, b.book_id), a.redeemed_by_user_id,
        coalesce(pr.price_piasters, 0)::bigint, a.redeemed_at
      from access_codes a
      join access_code_batches b on b.id = a.batch_id
      left join products pr on pr.id = b.product_id
      where a.state = 'REDEEMED' and a.redeemed_at >= ${start} and a.redeemed_at < ${end}
        ${course(sql`b.course_id`)}
      union all
      select 'MANUAL', g.kind::text, coalesce(g.course_id, g.book_id), g.student_user_id,
        coalesce(pr.price_piasters, 0)::bigint, g.created_at
      from access_grants g
      left join products pr on pr.id = g.product_id
      where g.source = 'MANUAL' and g.revoked_at is null
        and g.created_at >= ${start} and g.created_at < ${end}
        ${course(sql`g.course_id`)}`;
  }
}
