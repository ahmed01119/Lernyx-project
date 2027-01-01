import { Injectable } from '@nestjs/common';
import { KEPT_FOR, STREAM_IDLE_SECONDS, type VideoSettings } from '@edu/shared';
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import { type BookRow, books } from './book.schema.js';
import { type CourseRow, courses, courseUnits, type LessonRow, lessons } from './content.schema.js';
import {
  type LessonProgressRow,
  lessonProgress,
  type MediaProgressRow,
  mediaProgress,
  type WatchSessionRow,
  watchSessions,
} from './learning.schema.js';

/** Data access for watching (M1.5). The progress tables are row-level secured by workspace. */
@Injectable()
export class LearningRepository {
  /** An active workspace by its address (that table has no row-level security). */
  async activeWorkspace(tx: Tx, slug: string): Promise<WatchWorkspace | undefined> {
    const [row] = await tx
      .select(WORKSPACE_FIELDS)
      .from(workspaces)
      .where(
        and(
          eq(workspaces.slug, slug.toLowerCase()),
          eq(workspaces.status, 'ACTIVE'),
          isNull(workspaces.deletedAt),
        ),
      );
    return row && withSettings(row);
  }

  async activeWorkspaceById(tx: Tx, id: string): Promise<WatchWorkspace | undefined> {
    const [row] = await tx
      .select(WORKSPACE_FIELDS)
      .from(workspaces)
      .where(
        and(eq(workspaces.id, id), eq(workspaces.status, 'ACTIVE'), isNull(workspaces.deletedAt)),
      );
    return row && withSettings(row);
  }

  /** The workspace's video settings live in its settings document. */
  async setVideoSettings(tx: Tx, workspaceId: string, values: VideoSettings): Promise<void> {
    await tx
      .update(workspaces)
      .set({
        settings: sql`${workspaces.settings} || ${JSON.stringify(values)}::jsonb`,
      })
      .where(eq(workspaces.id, workspaceId));
  }

  /** What the watermark shows of the viewer. */
  async viewer(
    tx: Tx,
    userId: string,
  ): Promise<{ fullName: string; phone: string | null; email: string | null } | undefined> {
    const [row] = await tx
      .select({ fullName: users.fullName, phone: users.phone, email: users.email })
      .from(users)
      .where(eq(users.id, userId));
    return row;
  }

  /** The viewer's latest lesson progress across teachers (their own rows only). */
  async recentProgress(tx: Tx, userId: string, limit: number): Promise<LessonProgressRow[]> {
    return tx
      .select()
      .from(lessonProgress)
      .where(eq(lessonProgress.userId, userId))
      .orderBy(desc(lessonProgress.updatedAt))
      .limit(limit);
  }

  /** Courses with their lessons in the order students see them, in a few queries (M2.4a). */
  async coursesWithLessons(
    tx: Tx,
    ids: string[],
  ): Promise<{ course: CourseRow; lessons: LessonRow[] }[]> {
    if (!ids.length) return [];
    const found = await tx
      .select()
      .from(courses)
      .where(and(inArray(courses.id, ids), isNull(courses.deletedAt)));
    const rows = await tx
      .select({ lesson: lessons })
      .from(lessons)
      .innerJoin(courseUnits, eq(courseUnits.id, lessons.unitId))
      // Exams do not count towards watching progress (M3.1).
      .where(and(inArray(lessons.courseId, ids), eq(lessons.kind, 'LESSON')))
      .orderBy(
        asc(courseUnits.position),
        asc(courseUnits.id),
        asc(lessons.position),
        asc(lessons.id),
      );
    return found.map((course) => ({
      course,
      lessons: rows.map((r) => r.lesson).filter((l) => l.courseId === course.id),
    }));
  }

  async booksByIds(tx: Tx, ids: string[]): Promise<BookRow[]> {
    if (!ids.length) return [];
    return tx
      .select()
      .from(books)
      .where(and(inArray(books.id, ids), isNull(books.deletedAt)));
  }

  /** Any workspace's name and address, active or not. */
  async workspaceById(tx: Tx, id: string) {
    const [row] = await tx
      .select({ name: workspaces.name, slug: workspaces.slug, status: workspaces.status })
      .from(workspaces)
      .where(and(eq(workspaces.id, id), isNull(workspaces.deletedAt)));
    return row;
  }

  /** Students who opened and who finished each lesson of a course. */
  async watchStats(
    tx: Tx,
    courseId: string,
  ): Promise<{ lessonId: string; watchers: number; completed: number }[]> {
    return tx
      .select({
        lessonId: lessonProgress.lessonId,
        watchers: sql<number>`count(*) filter (where ${lessonProgress.percent} > 0 or ${lessonProgress.completedAt} is not null)::int`,
        completed: sql<number>`count(${lessonProgress.completedAt})::int`,
      })
      .from(lessonProgress)
      .where(eq(lessonProgress.courseId, courseId))
      .groupBy(lessonProgress.lessonId);
  }

  async mediaProgress(tx: Tx, userId: string, mediaIds: string[]): Promise<MediaProgressRow[]> {
    if (!mediaIds.length) return [];
    return tx
      .select()
      .from(mediaProgress)
      .where(and(eq(mediaProgress.userId, userId), inArray(mediaProgress.mediaAssetId, mediaIds)));
  }

  async lessonProgress(tx: Tx, userId: string, lessonIds: string[]): Promise<LessonProgressRow[]> {
    if (!lessonIds.length) return [];
    return tx
      .select()
      .from(lessonProgress)
      .where(and(eq(lessonProgress.userId, userId), inArray(lessonProgress.lessonId, lessonIds)));
  }

  async saveMediaProgress(
    tx: Tx,
    row: Pick<
      MediaProgressRow,
      | 'userId'
      | 'mediaAssetId'
      | 'workspaceId'
      | 'lessonId'
      | 'watchedPieces'
      | 'watchedSeconds'
      | 'positionSeconds'
    >,
  ): Promise<void> {
    await tx
      .insert(mediaProgress)
      .values(row)
      .onConflictDoUpdate({
        target: [mediaProgress.userId, mediaProgress.mediaAssetId],
        set: {
          watchedPieces: row.watchedPieces,
          watchedSeconds: row.watchedSeconds,
          positionSeconds: row.positionSeconds,
        },
      });
  }

  /** Saves a lesson's progress; once done, a lesson stays done. */
  async saveLessonProgress(
    tx: Tx,
    row: Pick<
      LessonProgressRow,
      'userId' | 'lessonId' | 'workspaceId' | 'courseId' | 'percent' | 'lastMediaId' | 'completedAt'
    >,
  ): Promise<LessonProgressRow> {
    const [saved] = await tx
      .insert(lessonProgress)
      .values(row)
      .onConflictDoUpdate({
        target: [lessonProgress.userId, lessonProgress.lessonId],
        set: {
          percent: sql`greatest(${lessonProgress.percent}, excluded.percent)`,
          lastMediaId: sql`coalesce(excluded.last_media_id, ${lessonProgress.lastMediaId})`,
          completedAt: sql`coalesce(${lessonProgress.completedAt}, excluded.completed_at)`,
          // Touched on every report, so "continue where you stopped" finds it first.
          updatedAt: sql`now()`,
        },
      })
      .returning();
    return saved;
  }

  async insertSession(
    tx: Tx,
    row: Pick<
      WatchSessionRow,
      | 'workspaceId'
      | 'userId'
      | 'mediaAssetId'
      | 'lessonId'
      | 'authSessionId'
      | 'ip'
      | 'userAgent'
      | 'isStaff'
    >,
  ): Promise<WatchSessionRow> {
    const [saved] = await tx.insert(watchSessions).values(row).returning();
    return saved;
  }

  /**
   * Whether the same student opened another video after this one, with the same teacher, and is
   * still playing it (SEC1). The team's previews do not count.
   */
  async playsElsewhere(tx: Tx, session: WatchSessionRow): Promise<boolean> {
    const [row] = await tx
      .select({ id: watchSessions.id })
      .from(watchSessions)
      .where(
        and(
          eq(watchSessions.userId, session.userId),
          eq(watchSessions.workspaceId, session.workspaceId),
          eq(watchSessions.isStaff, false),
          // Ids grow with time; `started_at` read here has lost its microseconds.
          gt(watchSessions.id, session.id),
          gt(
            watchSessions.lastSeenAt,
            sql`now() - make_interval(secs => ${sql.raw(String(STREAM_IDLE_SECONDS))})`,
          ),
        ),
      )
      .limit(1);
    return !!row;
  }

  /** The caller's own session, locked for the report. */
  async lockSession(tx: Tx, id: string, userId: string): Promise<WatchSessionRow | undefined> {
    const [row] = await tx
      .select()
      .from(watchSessions)
      .where(and(eq(watchSessions.id, id), eq(watchSessions.userId, userId)))
      .for('update');
    return row;
  }

  async touchSession(tx: Tx, id: string, addSeconds: number): Promise<void> {
    await tx
      .update(watchSessions)
      .set({
        watchedSeconds: sql`${watchSessions.watchedSeconds} + ${Math.round(addSeconds)}`,
        lastSeenAt: sql`now()`,
      })
      .where(eq(watchSessions.id, id));
  }

  /** Watch sessions over 12 months old (D125), `limit` at a time; returns how many went. */
  async removeOldWatchSessions(tx: Tx, limit: number): Promise<number> {
    const old = tx
      .select({ id: watchSessions.id })
      .from(watchSessions)
      .where(
        lt(
          watchSessions.startedAt,
          sql`now() - make_interval(months => ${KEPT_FOR.watchHistoryMonths})`,
        ),
      )
      .limit(limit);
    const deleted = await tx.delete(watchSessions).where(inArray(watchSessions.id, old));
    return deleted.rowCount ?? 0;
  }
}

export interface WatchWorkspace {
  id: string;
  name: string;
  slug: string;
  /** The video watermark is on (D10); off unless the teacher turns it on. */
  watermark: boolean;
  /** One video at a time for each student (SEC1); off unless turned on. */
  singleStream: boolean;
}

const WORKSPACE_FIELDS = {
  id: workspaces.id,
  name: workspaces.name,
  slug: workspaces.slug,
  settings: workspaces.settings,
};

function withSettings(row: { id: string; name: string; slug: string; settings: unknown }) {
  const settings = (row.settings ?? {}) as { watermark?: unknown; singleStream?: unknown };
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    watermark: settings.watermark === true,
    singleStream: settings.singleStream === true,
  };
}
