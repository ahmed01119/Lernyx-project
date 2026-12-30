import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNotNull, isNull, lte, max, min, ne, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { courses, lessons } from '../../content/infrastructure/content.schema.js';
import {
  liveClasses,
  type LiveRow,
  liveRecordings,
  liveVisits,
  type RecordingRow,
} from './live.schema.js';

/** A class with its place in a course, for lists across courses. */
const placed = {
  live: liveClasses,
  title: lessons.title,
  visibility: lessons.visibility,
  releaseAt: lessons.releaseAt,
  courseId: lessons.courseId,
  courseTitle: courses.title,
  status: courses.status,
  publishAt: courses.publishAt,
};

export interface Visit {
  lessonId: string;
  session: string;
  workspaceId: string;
  userId: string;
  joinedAt: Date;
  lastSeenAt: Date;
}

/** Data access for live classes (M7.1), in a transaction scoped to the teacher's workspace. */
@Injectable()
export class LiveRepository {
  async insert(tx: Tx, data: { lessonId: string; workspaceId: string }): Promise<void> {
    await tx.insert(liveClasses).values(data);
  }

  async find(tx: Tx, lessonId: string): Promise<LiveRow | undefined> {
    const [row] = await tx.select().from(liveClasses).where(eq(liveClasses.lessonId, lessonId));
    return row;
  }

  async findMany(tx: Tx, lessonIds: string[]): Promise<LiveRow[]> {
    if (!lessonIds.length) return [];
    return tx.select().from(liveClasses).where(inArray(liveClasses.lessonId, lessonIds));
  }

  async update(
    tx: Tx,
    lessonId: string,
    data: Partial<Omit<LiveRow, 'lessonId' | 'workspaceId' | 'createdAt' | 'updatedAt'>>,
  ): Promise<LiveRow> {
    const [row] = await tx
      .update(liveClasses)
      .set(data)
      .where(eq(liveClasses.lessonId, lessonId))
      .returning();
    return row;
  }

  // ---- The worker (M7.2): every workspace, in the platform's scope ----

  /** Classes not opened yet that start by `until`, whose students were not reminded. */
  async toRemind(tx: Tx, now: Date, until: Date, limit: number) {
    return this.placed(tx)
      .where(
        and(
          isNull(liveClasses.remindedAt),
          isNull(liveClasses.openedAt),
          sql`${liveClasses.startsAt} > ${now.toISOString()}`,
          lte(liveClasses.startsAt, until),
          isNull(courses.deletedAt),
        ),
      )
      .orderBy(asc(liveClasses.startsAt))
      .limit(limit);
  }

  /** Classes opened and not ended. */
  async open(tx: Tx, limit: number): Promise<LiveRow[]> {
    return tx
      .select()
      .from(liveClasses)
      .where(and(isNotNull(liveClasses.openedAt), isNull(liveClasses.endedAt)))
      .orderBy(asc(liveClasses.openedAt))
      .limit(limit);
  }

  async lock(tx: Tx, lessonId: string): Promise<LiveRow | undefined> {
    const [row] = await tx
      .select()
      .from(liveClasses)
      .where(eq(liveClasses.lessonId, lessonId))
      .for('update');
    return row;
  }

  // ---- Attendance (M7.2) ----

  /** Notes who is in the room now: a new visit, or a known one seen again. */
  async seen(tx: Tx, visits: Visit[]): Promise<void> {
    if (!visits.length) return;
    await tx
      .insert(liveVisits)
      .values(visits)
      .onConflictDoUpdate({
        target: [liveVisits.lessonId, liveVisits.session],
        set: { lastSeenAt: sql`greatest(${liveVisits.lastSeenAt}, excluded.last_seen_at)` },
      });
  }

  /** Each visitor's time in the room, all visits together. */
  async attendance(tx: Tx, lessonId: string) {
    return tx
      .select({
        userId: liveVisits.userId,
        seconds: sql<number>`sum(extract(epoch from ${liveVisits.lastSeenAt} - ${liveVisits.joinedAt}))::int`,
        firstJoinedAt: min(liveVisits.joinedAt),
        lastSeenAt: max(liveVisits.lastSeenAt),
      })
      .from(liveVisits)
      .where(eq(liveVisits.lessonId, lessonId))
      .groupBy(liveVisits.userId);
  }

  // ---- Recordings (M7.3) ----

  async insertRecording(
    tx: Tx,
    data: Pick<RecordingRow, 'workspaceId' | 'lessonId' | 'mediaAssetId' | 'userId'>,
  ): Promise<RecordingRow> {
    const [row] = await tx.insert(liveRecordings).values(data).returning();
    return row;
  }

  async lockRecording(tx: Tx, id: string): Promise<RecordingRow | undefined> {
    const [row] = await tx
      .select()
      .from(liveRecordings)
      .where(eq(liveRecordings.id, id))
      .for('update');
    return row;
  }

  /** Recordings not finished: a class's, or everyone's for the worker. */
  async openRecordings(tx: Tx, lessonId: string | null, limit: number): Promise<RecordingRow[]> {
    return tx
      .select()
      .from(liveRecordings)
      .where(
        and(
          isNull(liveRecordings.finishedAt),
          lessonId ? eq(liveRecordings.lessonId, lessonId) : undefined,
        ),
      )
      .orderBy(asc(liveRecordings.grewAt))
      .limit(limit);
  }

  async updateRecording(
    tx: Tx,
    id: string,
    data: Partial<Pick<RecordingRow, 'grewAt' | 'finishedAt'>>,
  ): Promise<void> {
    await tx.update(liveRecordings).set(data).where(eq(liveRecordings.id, id));
  }

  // ---- A student's coming classes (M7.2) ----

  /** Classes of these courses that are open, or start by `until`. */
  async coming(tx: Tx, courseIds: string[], until: Date) {
    if (!courseIds.length) return [];
    return this.placed(tx)
      .where(
        and(
          inArray(lessons.courseId, courseIds),
          ne(lessons.visibility, 'HIDDEN'),
          isNull(liveClasses.endedAt),
          or(isNotNull(liveClasses.openedAt), lte(liveClasses.startsAt, until)),
        ),
      )
      .orderBy(asc(liveClasses.startsAt));
  }

  private placed(tx: Tx) {
    return tx
      .select(placed)
      .from(liveClasses)
      .innerJoin(lessons, eq(lessons.id, liveClasses.lessonId))
      .innerJoin(courses, eq(courses.id, lessons.courseId));
  }
}
