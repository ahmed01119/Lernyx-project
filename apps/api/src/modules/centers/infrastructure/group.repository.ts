import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lte,
  min,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { LIVE_LIMITS, SESSION_CHANGE_LIMITS } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';
import {
  branches,
  centerStudents,
  groupEnrollments,
  type GroupSessionRow,
  groupSessions,
  type GroupSlotRow,
  groupSlots,
  type NewStudyGroupRow,
  rooms,
  type RoomRow,
  type StudyGroupRow,
  studyGroups,
} from './centers.schema.js';

/** The time zone every timetable is kept in (D98). */
const ZONE = 'Africa/Cairo';

export interface GroupFilter {
  archived: boolean;
  branchId?: string;
  teacherUserId?: string;
  subjectId?: string;
  gradeLevelId?: string;
}

/** Opened, not ended, and not left open past the longest a class goes on. */
export const isLive = () =>
  and(
    isNotNull(groupSessions.liveOpenedAt),
    isNull(groupSessions.liveEndedAt),
    gt(
      groupSessions.liveOpenedAt,
      sql`now() - make_interval(hours => ${LIVE_LIMITS.maxOpenHours})`,
    ),
  );

export type GroupFields = Omit<NewStudyGroupRow, 'id' | 'createdAt' | 'updatedAt' | 'archivedAt'>;

export interface SlotFields {
  weekday: number;
  startMinute: number;
  durationMinutes: number;
  roomId: string | null;
}

export interface Clash {
  kind: 'ROOM' | 'TEACHER';
  groupName: string;
  startsAt: Date;
}

export interface TimetableRow {
  sessionId: string;
  groupId: string;
  groupName: string;
  teacherUserId: string;
  subjectId: string;
  gradeLevelId: string;
  branchId: string;
  roomId: string | null;
  roomName: string | null;
  mode: StudyGroupRow['mode'];
  startsAt: Date;
  endsAt: Date;
  kind: GroupSessionRow['kind'];
  cancelled: boolean;
}

/** A center's groups, their weekly slots and sessions (M5.3). Runs in the caller's transaction. */
@Injectable()
export class GroupRepository {
  async list(tx: Tx, workspaceId: string, filter: GroupFilter): Promise<StudyGroupRow[]> {
    return tx
      .select()
      .from(studyGroups)
      .where(
        and(
          eq(studyGroups.workspaceId, workspaceId),
          filter.archived ? isNotNull(studyGroups.archivedAt) : isNull(studyGroups.archivedAt),
          filter.branchId ? eq(studyGroups.branchId, filter.branchId) : undefined,
          filter.teacherUserId ? eq(studyGroups.teacherUserId, filter.teacherUserId) : undefined,
          filter.subjectId ? eq(studyGroups.subjectId, filter.subjectId) : undefined,
          filter.gradeLevelId ? eq(studyGroups.gradeLevelId, filter.gradeLevelId) : undefined,
        ),
      )
      .orderBy(asc(studyGroups.name), asc(studyGroups.id));
  }

  async find(tx: Tx, workspaceId: string, id: string): Promise<StudyGroupRow | undefined> {
    const [row] = await tx
      .select()
      .from(studyGroups)
      .where(and(eq(studyGroups.workspaceId, workspaceId), eq(studyGroups.id, id)));
    return row;
  }

  async insert(tx: Tx, data: GroupFields): Promise<StudyGroupRow> {
    const [row] = await tx.insert(studyGroups).values(data).returning();
    return row;
  }

  async update(
    tx: Tx,
    workspaceId: string,
    id: string,
    data: Partial<GroupFields> & { archivedAt?: Date | null },
  ): Promise<void> {
    await tx
      .update(studyGroups)
      .set(data)
      .where(and(eq(studyGroups.workspaceId, workspaceId), eq(studyGroups.id, id)));
  }

  // ---- Places ----

  async branchNames(tx: Tx, ids: string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await tx
      .select({ id: branches.id, name: branches.name })
      .from(branches)
      .where(inArray(branches.id, [...new Set(ids)]));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  async rooms(tx: Tx, ids: (string | null)[]): Promise<Map<string, RoomRow>> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    if (wanted.length === 0) return new Map();
    const rows = await tx.select().from(rooms).where(inArray(rooms.id, wanted));
    return new Map(rows.map((r) => [r.id, r]));
  }

  // ---- Slots ----

  async slots(tx: Tx, groupIds: string[]): Promise<GroupSlotRow[]> {
    if (groupIds.length === 0) return [];
    return tx
      .select()
      .from(groupSlots)
      .where(inArray(groupSlots.groupId, groupIds))
      .orderBy(asc(groupSlots.weekday), asc(groupSlots.startMinute));
  }

  async replaceSlots(tx: Tx, group: StudyGroupRow, slots: SlotFields[]): Promise<void> {
    await tx.delete(groupSlots).where(eq(groupSlots.groupId, group.id));
    if (slots.length === 0) return;
    await tx
      .insert(groupSlots)
      .values(slots.map((s) => ({ ...s, workspaceId: group.workspaceId, groupId: group.id })));
  }

  /** Moves the slots of a group from one room to another (or to none, for an online group). */
  async moveSlots(tx: Tx, groupId: string, from: string | null, to: string | null): Promise<void> {
    await tx
      .update(groupSlots)
      .set({ roomId: to })
      .where(
        and(
          eq(groupSlots.groupId, groupId),
          from === null ? undefined : eq(groupSlots.roomId, from),
        ),
      );
  }

  // ---- Sessions ----

  /**
   * Removes the group's sessions still to come that its slots no longer make (all of them for an
   * archived group); past ones stay as they were (D98). One that stays the same keeps its id and
   * its reminder, and one already opened online early, or whose attendance was begun, is left to
   * go on (M7.4, M5.6a).
   */
  async dropFutureSessions(tx: Tx, groupId: string): Promise<void> {
    await tx.execute(sql`
      delete from group_sessions s
      where s.group_id = ${groupId} and s.starts_at > now() and s.live_opened_at is null
        and not exists (select 1 from attendance_records a where a.session_id = s.id)
        -- A cancelled one stays, so the slots never make it again (M5.7); a make-up or an added
        -- one stays while the group is open.
        and s.cancelled_at is null
        and (s.kind = 'REGULAR' or exists (
          select 1 from study_groups g where g.id = s.group_id and g.archived_at is not null))
        and not exists (
          select 1 from (${planned(groupId)}) p
          where p.starts_at = s.starts_at and p.ends_at = s.ends_at
            and p.teacher_user_id = s.teacher_user_id
            and p.room_id is not distinct from s.room_id
        )`);
  }

  /**
   * For these sessions (M5.7): the live make-up of each cancelled one, and when the session each
   * make-up replaces was.
   */
  async makeupLinks(tx: Tx, sessions: GroupSessionRow[]) {
    const makeups = new Map<string, { id: string; startsAt: string }>();
    const origins = new Map<string, { startsAt: string }>();
    const cancelled = sessions.filter((s) => s.cancelledAt).map((s) => s.id);
    const replaced = sessions.flatMap((s) => (s.makeupForId ? [s.makeupForId] : []));
    if (cancelled.length) {
      const rows = await tx
        .select({
          id: groupSessions.id,
          for: groupSessions.makeupForId,
          at: groupSessions.startsAt,
        })
        .from(groupSessions)
        .where(
          and(inArray(groupSessions.makeupForId, cancelled), isNull(groupSessions.cancelledAt)),
        );
      for (const r of rows) makeups.set(r.for!, { id: r.id, startsAt: r.at.toISOString() });
    }
    if (replaced.length) {
      const rows = await tx
        .select({ id: groupSessions.id, at: groupSessions.startsAt })
        .from(groupSessions)
        .where(inArray(groupSessions.id, replaced));
      for (const r of rows) origins.set(r.id, { startsAt: r.at.toISOString() });
    }
    return { makeups, origins };
  }

  /**
   * For "My groups" (M5.7): each group's kind of next session, and its sessions to come that were
   * cancelled, the first few, with their make-up.
   */
  async studentChanges(tx: Tx, groupIds: string[]) {
    const next = new Map<string, GroupSessionRow['kind']>();
    const cancelled = new Map<string, { startsAt: string; makeupAt: string | null }[]>();
    if (!groupIds.length) return { next, cancelled };
    const ids = sql.join(
      groupIds.map((g) => sql`${g}::uuid`),
      sql`, `,
    );
    const kinds = await tx.execute<{ group_id: string; kind: GroupSessionRow['kind'] }>(sql`
      select distinct on (group_id) group_id, kind from group_sessions
      where group_id in (${ids}) and starts_at > now() and cancelled_at is null
      order by group_id, starts_at`);
    for (const r of kinds.rows) next.set(r.group_id, r.kind);
    const rows = await tx.execute<{
      group_id: string;
      starts_at: Date;
      makeup_at: Date | null;
    }>(sql`
      select s.group_id, s.starts_at, m.starts_at as makeup_at
      from group_sessions s
      left join group_sessions m on m.makeup_for_id = s.id and m.cancelled_at is null
      where s.group_id in (${ids}) and s.starts_at > now() and s.cancelled_at is not null
      order by s.starts_at`);
    for (const r of rows.rows) {
      const list = cancelled.get(r.group_id) ?? [];
      if (list.length >= SESSION_CHANGE_LIMITS.shownCancelled) continue;
      list.push({
        startsAt: new Date(r.starts_at).toISOString(),
        makeupAt: r.makeup_at ? new Date(r.makeup_at).toISOString() : null,
      });
      cancelled.set(r.group_id, list);
    }
    return { next, cancelled };
  }

  /** The group's students now without an account: a change reaches them by phone only. */
  async withoutAccount(tx: Tx, groupId: string): Promise<number> {
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(groupEnrollments)
      .innerJoin(centerStudents, eq(centerStudents.id, groupEnrollments.studentId))
      .where(
        and(
          eq(groupEnrollments.groupId, groupId),
          eq(groupEnrollments.status, 'ACTIVE'),
          isNull(centerStudents.userId),
        ),
      );
    return row?.n ?? 0;
  }

  /** Make-ups and added sessions to come follow the group's teacher when it changes (M5.7). */
  async followTeacher(tx: Tx, groupId: string): Promise<void> {
    await tx.execute(sql`
      update group_sessions s set teacher_user_id = g.teacher_user_id
      from study_groups g
      where g.id = s.group_id and s.group_id = ${groupId} and s.kind <> 'REGULAR'
        and s.starts_at > now() and s.cancelled_at is null and s.live_opened_at is null
        and s.teacher_user_id <> g.teacher_user_id`);
  }

  /**
   * The first session the group's slots would make that clashes with another group's session in
   * the same room, or with the same teacher in this center. Null when the times are free.
   */
  async firstClash(tx: Tx, groupId: string): Promise<Clash | null> {
    const result = await tx.execute<{
      kind: 'ROOM' | 'TEACHER';
      group_name: string;
      starts_at: string;
    }>(sql`
      with planned as (${planned(groupId)})
      select case when e.room_id = p.room_id then 'ROOM' else 'TEACHER' end as kind,
             g.name as group_name, e.starts_at
      from planned p
      join group_sessions e on (e.group_id <> ${groupId} or e.kind <> 'REGULAR')
        and e.cancelled_at is null
        and tstzrange(e.starts_at, e.ends_at) && tstzrange(p.starts_at, p.ends_at)
        and (e.room_id = p.room_id or e.teacher_user_id = p.teacher_user_id)
      join study_groups g on g.id = e.group_id
      order by p.starts_at, e.starts_at
      limit 1`);
    const row = result.rows[0];
    return row
      ? { kind: row.kind, groupName: row.group_name, startsAt: new Date(row.starts_at) }
      : null;
  }

  /**
   * Makes the sessions of the group's slots that are not there yet, from now until the end of its
   * academic year. Run after `dropFutureSessions`.
   */
  async makeSessions(tx: Tx, groupId: string): Promise<number> {
    // Kept sessions follow the slot that makes them now: slots are replaced, not changed.
    await tx.execute(sql`
      update group_sessions s set slot_id = p.slot_id
      from (${planned(groupId)}) p
      where s.group_id = ${groupId} and s.starts_at = p.starts_at
        and s.slot_id is distinct from p.slot_id`);
    const result = await tx.execute(sql`
      insert into group_sessions
        (workspace_id, group_id, slot_id, teacher_user_id, room_id, starts_at, ends_at)
      select workspace_id, group_id, slot_id, teacher_user_id, room_id, starts_at, ends_at
      from (${planned(groupId)}) p
      where not exists (
        select 1 from group_sessions s
        where s.group_id = p.group_id and s.starts_at > now()
          and (s.starts_at = p.starts_at
            or ((s.live_opened_at is not null
                or exists (select 1 from attendance_records a where a.session_id = s.id))
              and tstzrange(s.starts_at, s.ends_at) && tstzrange(p.starts_at, p.ends_at)))
      )`);
    return result.rowCount ?? 0;
  }

  /** The session going on and the next ones, and any still open in the online room (M7.4). */
  async upcoming(tx: Tx, groupId: string, limit: number): Promise<GroupSessionRow[]> {
    return tx
      .select()
      .from(groupSessions)
      .where(
        and(eq(groupSessions.groupId, groupId), or(gt(groupSessions.endsAt, sql`now()`), isLive())),
      )
      .orderBy(asc(groupSessions.startsAt))
      .limit(limit);
  }

  /** Past sessions that were given online, latest first (M7.4). */
  async recentOnline(tx: Tx, groupId: string, limit: number) {
    return tx
      .select({ id: groupSessions.id, startsAt: groupSessions.startsAt })
      .from(groupSessions)
      .where(
        and(
          eq(groupSessions.groupId, groupId),
          isNotNull(groupSessions.liveOpenedAt),
          sql`not ${isLive()}`,
          lte(groupSessions.endsAt, sql`now()`),
        ),
      )
      .orderBy(desc(groupSessions.startsAt))
      .limit(limit);
  }

  async remaining(tx: Tx, groupId: string): Promise<number> {
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(groupSessions)
      .where(
        and(
          eq(groupSessions.groupId, groupId),
          gt(groupSessions.startsAt, sql`now()`),
          isNull(groupSessions.cancelledAt),
        ),
      );
    return row?.n ?? 0;
  }

  async nextSessions(tx: Tx, groupIds: string[]): Promise<Map<string, Date>> {
    if (groupIds.length === 0) return new Map();
    const rows = await tx
      .select({ groupId: groupSessions.groupId, at: min(groupSessions.startsAt) })
      .from(groupSessions)
      .where(
        and(
          inArray(groupSessions.groupId, groupIds),
          gt(groupSessions.startsAt, sql`now()`),
          isNull(groupSessions.cancelledAt),
        ),
      )
      .groupBy(groupSessions.groupId);
    return new Map(rows.filter((r) => r.at).map((r) => [r.groupId, r.at as Date]));
  }

  /**
   * Sessions of open groups in the week starting on `weekStart` (a Saturday, YYYY-MM-DD, Cairo).
   * `teacherUserId` limits them to one teacher's groups.
   */
  async week(
    tx: Tx,
    workspaceId: string,
    weekStart: string,
    filter: { branchId?: string; roomId?: string; teacherUserId?: string },
  ): Promise<TimetableRow[]> {
    const from = sql`(${weekStart}::date)::timestamp at time zone ${ZONE}`;
    const to = sql`(${weekStart}::date + 7)::timestamp at time zone ${ZONE}`;
    const where: SQL[] = [
      eq(groupSessions.workspaceId, workspaceId),
      isNull(studyGroups.archivedAt),
      sql`${groupSessions.startsAt} >= ${from}`,
      sql`${groupSessions.startsAt} < ${to}`,
    ];
    if (filter.branchId) where.push(eq(studyGroups.branchId, filter.branchId));
    if (filter.roomId) where.push(eq(groupSessions.roomId, filter.roomId));
    if (filter.teacherUserId) where.push(eq(groupSessions.teacherUserId, filter.teacherUserId));
    return tx
      .select({
        sessionId: groupSessions.id,
        groupId: studyGroups.id,
        groupName: studyGroups.name,
        teacherUserId: groupSessions.teacherUserId,
        subjectId: studyGroups.subjectId,
        gradeLevelId: studyGroups.gradeLevelId,
        branchId: studyGroups.branchId,
        roomId: groupSessions.roomId,
        roomName: rooms.name,
        mode: studyGroups.mode,
        startsAt: groupSessions.startsAt,
        endsAt: groupSessions.endsAt,
        kind: groupSessions.kind,
        cancelled: sql<boolean>`${groupSessions.cancelledAt} is not null`,
      })
      .from(groupSessions)
      .innerJoin(studyGroups, eq(studyGroups.id, groupSessions.groupId))
      .leftJoin(rooms, eq(rooms.id, groupSessions.roomId))
      .where(and(...where))
      .orderBy(asc(groupSessions.startsAt), asc(studyGroups.name));
  }

  /** The Saturday that starts the week of `day` (or of today, in Cairo), as YYYY-MM-DD. */
  async weekStart(tx: Tx, day: string | undefined): Promise<string> {
    const base = day ? sql`${day}::date` : sql`(now() at time zone ${ZONE})::date`;
    const result = await tx.execute<{ start: string }>(
      sql`select to_char(d - ((extract(dow from d)::int + 1) % 7), 'YYYY-MM-DD') as start
          from (select ${base} as d) x`,
    );
    return result.rows[0].start;
  }

  /** Serialises timetable changes in one center, so the clash check sees every other save. */
  async lockTimetable(tx: Tx, workspaceId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`timetable:${workspaceId}`}, 0))`,
    );
  }
}

/**
 * The sessions a group's slots make from now until the end of its academic year: each slot's day
 * of the week on every date, at its time in Cairo (daylight saving included).
 */
function planned(groupId: string): SQL {
  return sql`
    select g.workspace_id, g.id as group_id, s.id as slot_id, g.teacher_user_id, s.room_id,
           t.starts_at, t.starts_at + make_interval(mins => s.duration_minutes::int) as ends_at
    from study_groups g
    join academic_years y on y.id = g.academic_year_id
    join group_slots s on s.group_id = g.id
    cross join lateral (
      select (d::date + make_interval(mins => s.start_minute::int))::timestamp
               at time zone ${ZONE} as starts_at
      from generate_series(
        greatest((now() at time zone ${ZONE})::date, y.starts_on)::timestamp,
        y.ends_on::timestamp,
        interval '1 day'
      ) d
      where extract(dow from d)::int = s.weekday
    ) t
    where g.id = ${groupId} and g.archived_at is null and t.starts_at > now()`;
}
