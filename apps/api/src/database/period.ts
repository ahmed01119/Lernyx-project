import type { ReportBucket } from '@edu/shared';
import { type SQL, sql } from 'drizzle-orm';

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
