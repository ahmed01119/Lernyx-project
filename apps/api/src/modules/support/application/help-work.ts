import { Injectable } from '@nestjs/common';
import type { ReportBucket } from '@edu/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { type ActivityPart, activityOf, type Period } from '../../../database/period.js';

/** A count of work waiting, and since when the oldest of it waits. */
export interface WaitingCount {
  count: number;
  since: Date | null;
}

/**
 * Help requests waiting for the team, for the console's "my work today" (M4.5b-1), for the other
 * modules (section 7.1). Runs in the caller's transaction, scoped to the workspace.
 */
@Injectable()
export class HelpWork {
  /** Help requests opened, per day or month and in all, and by whom where (M4.5c-1). */
  platformOpened(tx: Tx, p: Period, bucket: ReportBucket): Promise<ActivityPart> {
    return activityOf(
      tx,
      sql`select workspace_id, student_user_id as student, created_at as at from tickets
        where type = 'HELP'`,
      p,
      bucket,
      false,
    );
  }

  /**
   * Open requests the member holds (since the oldest one still waiting for an answer), and new
   * requests nobody holds yet.
   */
  async waiting(tx: Tx, memberId: string): Promise<{ mine: WaitingCount; free: WaitingCount }> {
    const result = await tx.execute<{
      mine: number | string;
      mine_since: string | Date | null;
      free: number | string;
      free_since: string | Date | null;
    }>(sql`
      select
        count(*) filter (where assignee_user_id = ${memberId}) as mine,
        min(last_at) filter (where assignee_user_id = ${memberId} and status = 'NEW') as mine_since,
        count(*) filter (where assignee_user_id is null and status = 'NEW') as free,
        min(last_at) filter (where assignee_user_id is null and status = 'NEW') as free_since
      from tickets where type = 'HELP' and status <> 'CLOSED'`);
    const r = result.rows[0];
    const at = (v: string | Date | null | undefined) => (v ? new Date(v) : null);
    return {
      mine: { count: Number(r?.mine ?? 0), since: at(r?.mine_since) },
      free: { count: Number(r?.free ?? 0), since: at(r?.free_since) },
    };
  }
}
