import { Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { type GroupSessionRow, groupSessions, rooms, studyGroups } from './centers.schema.js';

const ZONE = 'Africa/Cairo';

/** What a new or restored session would clash with: a room or a teacher already taken. */
export interface SessionClash {
  kind: 'ROOM' | 'TEACHER';
  groupName: string;
  startsAt: Date;
}

/**
 * Cancelled sessions, make-ups and added ones (M5.7). Runs in the center's scope, in the caller's
 * transaction.
 */
@Injectable()
export class SessionChangeRepository {
  /** A day and minute on Cairo's clock, as an instant. */
  async cairoInstant(tx: Tx, date: string, minute: number): Promise<Date> {
    const result = await tx.execute<{ at: string | Date }>(
      sql`select ((${date}::date + make_interval(mins => ${minute}::int))::timestamp
                  at time zone ${ZONE}) as at`,
    );
    return new Date(result.rows[0].at);
  }

  async hasMarks(tx: Tx, sessionId: string): Promise<boolean> {
    const result = await tx.execute(
      sql`select 1 from attendance_records where session_id = ${sessionId} limit 1`,
    );
    return result.rows.length > 0;
  }

  /** The make-up given in place of a cancelled session, if one stands. */
  async makeupOf(tx: Tx, sessionId: string): Promise<GroupSessionRow | undefined> {
    const [row] = await tx
      .select()
      .from(groupSessions)
      .where(and(eq(groupSessions.makeupForId, sessionId), isNull(groupSessions.cancelledAt)));
    return row;
  }

  async cancel(
    tx: Tx,
    sessionId: string,
    by: { userId: string; reason: string | null; at: Date },
  ): Promise<GroupSessionRow> {
    const [row] = await tx
      .update(groupSessions)
      .set({ cancelledAt: by.at, cancelledByUserId: by.userId, cancelReason: by.reason })
      .where(eq(groupSessions.id, sessionId))
      .returning();
    return row;
  }

  async restore(tx: Tx, sessionId: string): Promise<GroupSessionRow> {
    const [row] = await tx
      .update(groupSessions)
      .set({ cancelledAt: null, cancelledByUserId: null, cancelReason: null })
      .where(eq(groupSessions.id, sessionId))
      .returning();
    return row;
  }

  async insert(
    tx: Tx,
    row: Pick<
      GroupSessionRow,
      | 'workspaceId'
      | 'groupId'
      | 'teacherUserId'
      | 'roomId'
      | 'startsAt'
      | 'endsAt'
      | 'kind'
      | 'makeupForId'
    >,
  ): Promise<GroupSessionRow> {
    const [inserted] = await tx.insert(groupSessions).values(row).returning();
    return inserted;
  }

  /** The first session standing in the same room, or with the same teacher, at that time. */
  async clash(
    tx: Tx,
    at: { startsAt: Date; endsAt: Date; roomId: string | null; teacherUserId: string },
    exceptId?: string,
  ): Promise<SessionClash | null> {
    const result = await tx.execute<{
      kind: 'ROOM' | 'TEACHER';
      group_name: string;
      starts_at: string | Date;
    }>(sql`
      select case when ${at.roomId}::uuid is not null and e.room_id = ${at.roomId}::uuid
                  then 'ROOM' else 'TEACHER' end as kind,
             g.name as group_name, e.starts_at
      from group_sessions e
      join study_groups g on g.id = e.group_id
      where e.cancelled_at is null
        and e.id is distinct from ${exceptId ?? null}::uuid
        and tstzrange(e.starts_at, e.ends_at) && tstzrange(${at.startsAt}, ${at.endsAt})
        and (e.room_id = ${at.roomId}::uuid or e.teacher_user_id = ${at.teacherUserId}::uuid)
      order by e.starts_at
      limit 1`);
    const row = result.rows[0];
    return row
      ? { kind: row.kind, groupName: row.group_name, startsAt: new Date(row.starts_at) }
      : null;
  }

  /**
   * A branch's sessions on one day in Cairo that may still be cancelled: to come, not cancelled,
   * not opened online and with no marks.
   */
  async day(tx: Tx, branchId: string, date: string) {
    return tx
      .select({ session: groupSessions, group: studyGroups, roomName: rooms.name })
      .from(groupSessions)
      .innerJoin(studyGroups, eq(studyGroups.id, groupSessions.groupId))
      .leftJoin(rooms, eq(rooms.id, groupSessions.roomId))
      .where(
        and(
          eq(studyGroups.branchId, branchId),
          isNull(studyGroups.archivedAt),
          isNull(groupSessions.cancelledAt),
          isNull(groupSessions.liveOpenedAt),
          sql`${groupSessions.startsAt} > now()`,
          sql`(${groupSessions.startsAt} at time zone ${ZONE})::date = ${date}::date`,
          sql`not exists (select 1 from attendance_records a where a.session_id = ${groupSessions.id})`,
        ),
      )
      .orderBy(groupSessions.startsAt, studyGroups.name);
  }
}
