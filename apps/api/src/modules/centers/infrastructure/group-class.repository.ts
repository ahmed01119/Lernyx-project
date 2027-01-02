import { Injectable } from '@nestjs/common';
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  max,
  min,
  or,
  sql,
} from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import { isLive } from './group.repository.js';
import {
  centerStudents,
  groupEnrollments,
  type GroupSessionRow,
  groupSessions,
  groupSessionVisits,
  type StudyGroupRow,
  studyGroups,
} from './centers.schema.js';

export interface SessionOfGroup {
  session: GroupSessionRow;
  group: StudyGroupRow;
}

export type SessionMarks = Partial<
  Pick<
    GroupSessionRow,
    'liveStartedAt' | 'liveOpenedAt' | 'liveEndedAt' | 'remindedAt' | 'hostSeenAt'
  >
>;

export type SessionVisit = typeof groupSessionVisits.$inferInsert;

/** Group sessions given online (M7.4), in the caller's transaction and scope. */
@Injectable()
export class GroupClassRepository {
  async find(tx: Tx, sessionId: string, lock = false): Promise<SessionOfGroup | undefined> {
    const query = tx
      .select({ session: groupSessions, group: studyGroups })
      .from(groupSessions)
      .innerJoin(studyGroups, eq(studyGroups.id, groupSessions.groupId))
      .where(eq(groupSessions.id, sessionId));
    const [row] = await (lock ? query.for('update', { of: groupSessions }) : query);
    return row;
  }

  async mark(tx: Tx, sessionId: string, marks: SessionMarks): Promise<GroupSessionRow> {
    const [row] = await tx
      .update(groupSessions)
      .set(marks)
      .where(eq(groupSessions.id, sessionId))
      .returning();
    return row;
  }

  /** The group's sessions that are open or not over yet, the first few. */
  async current(tx: Tx, groupId: string): Promise<GroupSessionRow[]> {
    return tx
      .select()
      .from(groupSessions)
      .where(
        and(
          eq(groupSessions.groupId, groupId),
          isNull(groupSessions.cancelledAt),
          or(isLive(), gt(groupSessions.endsAt, sql`now()`)),
        ),
      )
      .orderBy(asc(groupSessions.startsAt))
      .limit(10);
  }

  /** Which of these groups have a session open now. */
  async liveGroups(tx: Tx, groupIds: string[]): Promise<Set<string>> {
    if (!groupIds.length) return new Set();
    const rows = await tx
      .select({ groupId: groupSessions.groupId })
      .from(groupSessions)
      .where(and(inArray(groupSessions.groupId, groupIds), isLive()));
    return new Set(rows.map((r) => r.groupId));
  }

  /** Centers the student may enter by this address. */
  async center(tx: Tx, slug: string): Promise<{ id: string; name: string } | undefined> {
    const [row] = await tx
      .select({ id: workspaces.id, name: workspaces.name })
      .from(workspaces)
      .where(and(eq(workspaces.slug, slug), eq(workspaces.status, 'ACTIVE')));
    return row;
  }

  async centerName(tx: Tx, workspaceId: string): Promise<string> {
    const [row] = await tx
      .select({ name: workspaces.name })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));
    return row?.name ?? '';
  }

  // ---- Students ----

  /** The student's records in every center (outside any workspace). */
  async studentRecords(tx: Tx, userId: string) {
    return tx
      .select({ id: centerStudents.id, workspaceId: centerStudents.workspaceId })
      .from(centerStudents)
      .where(eq(centerStudents.userId, userId));
  }

  /** The open group this record has a place in now. */
  async placeIn(tx: Tx, studentId: string, groupId: string): Promise<StudyGroupRow | undefined> {
    const [row] = await tx
      .select({ group: studyGroups })
      .from(groupEnrollments)
      .innerJoin(studyGroups, eq(studyGroups.id, groupEnrollments.groupId))
      .where(
        and(
          eq(groupEnrollments.studentId, studentId),
          eq(groupEnrollments.groupId, groupId),
          eq(groupEnrollments.status, 'ACTIVE'),
          isNull(studyGroups.archivedAt),
        ),
      );
    return row?.group;
  }

  /** Accounts with a place in each group now. */
  async accountsIn(tx: Tx, groupIds: string[]): Promise<Map<string, string[]>> {
    const found = new Map<string, string[]>();
    if (!groupIds.length) return found;
    const rows = await tx
      .select({ groupId: groupEnrollments.groupId, userId: centerStudents.userId })
      .from(groupEnrollments)
      .innerJoin(centerStudents, eq(centerStudents.id, groupEnrollments.studentId))
      .where(
        and(
          inArray(groupEnrollments.groupId, groupIds),
          eq(groupEnrollments.status, 'ACTIVE'),
          isNotNull(centerStudents.userId),
        ),
      );
    for (const r of rows) found.set(r.groupId, [...(found.get(r.groupId) ?? []), r.userId!]);
    return found;
  }

  /** Students who had a place in the group at some point of the session, with or without one now. */
  async studentsDuring(tx: Tx, session: GroupSessionRow) {
    return tx
      .select({
        id: centerStudents.id,
        userId: centerStudents.userId,
        fullName: centerStudents.fullName,
        holds: sql<boolean>`bool_or(${groupEnrollments.status} = 'ACTIVE')`,
      })
      .from(groupEnrollments)
      .innerJoin(centerStudents, eq(centerStudents.id, groupEnrollments.studentId))
      .where(
        and(
          eq(groupEnrollments.groupId, session.groupId),
          lt(groupEnrollments.startedAt, session.endsAt),
          or(isNull(groupEnrollments.endedAt), gt(groupEnrollments.endedAt, session.startsAt)),
        ),
      )
      .groupBy(centerStudents.id);
  }

  /** The next online session of each group the record has a place in: open now, or by `until`. */
  async coming(tx: Tx, studentId: string, now: Date, until: Date) {
    const rows = await tx
      .select({
        groupId: studyGroups.id,
        groupName: studyGroups.name,
        startsAt: groupSessions.startsAt,
        live: sql<boolean>`${isLive()}`,
      })
      .from(groupEnrollments)
      .innerJoin(studyGroups, eq(studyGroups.id, groupEnrollments.groupId))
      .innerJoin(groupSessions, eq(groupSessions.groupId, studyGroups.id))
      .where(
        and(
          eq(groupEnrollments.studentId, studentId),
          eq(groupEnrollments.status, 'ACTIVE'),
          isNull(studyGroups.archivedAt),
          isNull(groupSessions.cancelledAt),
          or(
            isLive(),
            // A group that meets in both ways is online only once its teacher opens the room.
            and(
              eq(studyGroups.mode, 'ONLINE'),
              isNull(groupSessions.liveOpenedAt),
              gt(groupSessions.endsAt, now),
              lte(groupSessions.startsAt, until),
            ),
          ),
        ),
      )
      .orderBy(asc(groupSessions.startsAt));
    const next = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      const known = next.get(r.groupId);
      if (!known || (r.live && !known.live)) next.set(r.groupId, r);
    }
    return [...next.values()];
  }

  // ---- Attendance ----

  /** Notes who is in the room now: a new visit, or a known one seen again. */
  async seen(tx: Tx, visits: SessionVisit[]): Promise<void> {
    if (!visits.length) return;
    await tx
      .insert(groupSessionVisits)
      .values(visits)
      .onConflictDoUpdate({
        target: [groupSessionVisits.sessionId, groupSessionVisits.connection],
        set: { lastSeenAt: sql`greatest(${groupSessionVisits.lastSeenAt}, excluded.last_seen_at)` },
      });
  }

  /** Each visitor's time in the room, all visits together. */
  async attendance(tx: Tx, sessionId: string) {
    return tx
      .select({
        userId: groupSessionVisits.userId,
        seconds: sql<number>`sum(extract(epoch from ${groupSessionVisits.lastSeenAt} - ${groupSessionVisits.joinedAt}))::int`,
        firstJoinedAt: min(groupSessionVisits.joinedAt),
        lastSeenAt: max(groupSessionVisits.lastSeenAt),
      })
      .from(groupSessionVisits)
      .where(eq(groupSessionVisits.sessionId, sessionId))
      .groupBy(groupSessionVisits.userId);
  }

  // ---- The worker: every center, in the platform's scope ----

  /** Online groups' sessions that start by `until`, whose students were not reminded. */
  async toRemind(
    tx: Tx,
    now: Date,
    until: Date,
    limit: number,
  ): Promise<(SessionOfGroup & { center: string })[]> {
    return tx
      .select({ session: groupSessions, group: studyGroups, center: workspaces.name })
      .from(groupSessions)
      .innerJoin(studyGroups, eq(studyGroups.id, groupSessions.groupId))
      .innerJoin(workspaces, eq(workspaces.id, groupSessions.workspaceId))
      .where(
        and(
          eq(studyGroups.mode, 'ONLINE'),
          isNull(studyGroups.archivedAt),
          isNull(groupSessions.remindedAt),
          isNull(groupSessions.liveOpenedAt),
          isNull(groupSessions.cancelledAt),
          gt(groupSessions.startsAt, now),
          lte(groupSessions.startsAt, until),
        ),
      )
      .orderBy(asc(groupSessions.startsAt))
      .limit(limit);
  }

  /** Sessions opened and not ended. */
  async open(tx: Tx, limit: number): Promise<GroupSessionRow[]> {
    return tx
      .select()
      .from(groupSessions)
      .where(and(isNotNull(groupSessions.liveOpenedAt), isNull(groupSessions.liveEndedAt)))
      .orderBy(asc(groupSessions.liveOpenedAt))
      .limit(limit);
  }
}
