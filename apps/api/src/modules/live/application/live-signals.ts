import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';

/** What the other modules ask about live classes (section 7.1). Runs in the caller's transaction. */
@Injectable()
export class LiveSignals {
  /** Classes of the course given and ended since a time, and those the student came to (M10.2). */
  async attendance(
    tx: Tx,
    studentId: string,
    courseId: string,
    since: Date,
  ): Promise<{ held: number; attended: number }> {
    const result = await tx.execute<{ held: number | string; attended: number | string }>(sql`
      select count(*) as held,
        count(*) filter (where exists (
          select 1 from live_visits v where v.lesson_id = c.lesson_id and v.user_id = ${studentId}
        )) as attended
      from live_classes c
      join lessons l on l.id = c.lesson_id and l.visibility <> 'HIDDEN'
      where l.course_id = ${courseId} and c.started_at is not null
        and c.ended_at > ${since.toISOString()}::timestamptz`);
    const [r] = result.rows;
    return { held: Number(r.held), attended: Number(r.attended) };
  }
}
