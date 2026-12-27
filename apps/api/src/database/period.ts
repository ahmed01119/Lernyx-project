import type { ReportBucket } from '@edu/shared';
import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from './database.service.js';

/** A period of Cairo days, both ends included (YYYY-MM-DD), for reports (M4.5a). */
export interface Period {
  from: string;
  to: string;
}

/** The period's start and end as instants, to compare timestamps with. */
export function periodBounds(p: Period): { start: SQL; end: SQL } {
  return {
    start: sql`(${p.from}::date)::timestamp at time zone 'Africa/Cairo'`,
    end: sql`(${p.to}::date + 1)::timestamp at time zone 'Africa/Cairo'`,
  };
}

/** A timestamp's day (YYYY-MM-DD) or month (YYYY-MM) on Egypt's calendar. */
export function bucketOf(column: SQL, bucket: ReportBucket): SQL {
  return bucket === 'DAY'
    ? sql`to_char(${column} at time zone 'Africa/Cairo', 'YYYY-MM-DD')`
    : sql`to_char(${column} at time zone 'Africa/Cairo', 'YYYY-MM')`;
}

/** A student's activity in one workspace over a period, and their last action there. */
export interface StudentActivity {
  workspaceId: string;
  studentId: string;
  lastAt: Date;
}

/** Events in a period (M4.5c-1): per day or month, in all, and who acted where. */
export interface ActivityPart {
  series: { at: string; value: number }[];
  total: number;
  pairs: StudentActivity[];
}

/**
 * Counts events for the platform reports (M4.5c-1). `events` selects `workspace_id`, `student`
 * and `at` for one kind of event; each module passes its own. `distinct`: count students per day
 * or month (and in all) instead of events. Pairs list each student once per workspace.
 */
export async function activityOf(
  tx: Tx,
  events: SQL,
  p: Period,
  bucket: ReportBucket,
  distinct: boolean,
): Promise<ActivityPart> {
  const { start, end } = periodBounds(p);
  const what = distinct ? sql`count(distinct student)` : sql`count(*)`;
  const inPeriod = sql`select * from (${events}) e where at >= ${start} and at < ${end}`;
  const series = await tx.execute<{ at: string; n: number | string }>(sql`
    select ${bucketOf(sql`at`, bucket)} as at, ${what} as n from (${inPeriod}) x
    group by 1 order by 1`);
  // Events add up from the days, in the same read; students are counted once over the period.
  const counted = series.rows.map((r) => ({ at: r.at, value: Number(r.n) }));
  const total = distinct
    ? Number(
        (
          await tx.execute<{ n: number | string }>(sql`
            select count(distinct student) as n from (${inPeriod}) x`)
        ).rows[0]?.n ?? 0,
      )
    : counted.reduce((n, x) => n + x.value, 0);
  const pairs = await tx.execute<{ workspace_id: string; student: string; last_at: string | Date }>(
    sql`select workspace_id, student, max(at) as last_at from (${inPeriod}) x group by 1, 2`,
  );
  return {
    series: counted,
    total,
    pairs: pairs.rows.map((r) => ({
      workspaceId: r.workspace_id,
      studentId: r.student,
      lastAt: new Date(r.last_at),
    })),
  };
}
