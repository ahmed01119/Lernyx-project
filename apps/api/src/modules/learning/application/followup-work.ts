import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';

/** A count of students to follow up, and since when the oldest waits. */
export interface FollowupCount {
  count: number;
  since: Date | null;
}

/**
 * Students waiting for the team's follow-up, for the console's "my work today" (M4.5b-1), for
 * the other modules (section 7.1). Runs in the caller's transaction, scoped to the workspace.
 */
@Injectable()
export class FollowupWork {
  /**
   * Students the member follows up with an open alert or a call due (as the follow-up page's
   * "mine" tab), and students with open alerts whom nobody follows up yet.
   */
  async waiting(tx: Tx, memberId: string): Promise<{ mine: FollowupCount; free: FollowupCount }> {
    const result = await tx.execute<{
      mine: number | string;
      mine_since: string | Date | null;
      free: number | string;
      free_since: string | Date | null;
    }>(sql`
      with students as (
        select a.student_user_id as id, min(a.opened_at) as since from student_alerts a
        where a.status = 'OPEN'
        group by a.student_user_id
        union all
        select f.student_user_id, f.next_at from student_followups f
        where f.next_at <= now()
          and not exists (
            select 1 from student_alerts a
            where a.student_user_id = f.student_user_id and a.status = 'OPEN'
          )
      )
      select
        count(*) filter (where f.holder_user_id = ${memberId}) as mine,
        min(s.since) filter (where f.holder_user_id = ${memberId}) as mine_since,
        count(*) filter (where f.holder_user_id is null) as free,
        min(s.since) filter (where f.holder_user_id is null) as free_since
      from students s
      left join student_followups f on f.student_user_id = s.id`);
    const r = result.rows[0];
    const at = (v: string | Date | null | undefined) => (v ? new Date(v) : null);
    return {
      mine: { count: Number(r?.mine ?? 0), since: at(r?.mine_since) },
      free: { count: Number(r?.free ?? 0), since: at(r?.free_since) },
    };
  }
}
