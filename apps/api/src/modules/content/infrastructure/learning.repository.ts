import { Injectable } from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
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
  async activeWorkspace(
    tx: Tx,
    slug: string,
  ): Promise<{ id: string; name: string; slug: string } | undefined> {
    const [row] = await tx
      .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
      .from(workspaces)
      .where(
        and(
          eq(workspaces.slug, slug.toLowerCase()),
          eq(workspaces.status, 'ACTIVE'),
          isNull(workspaces.deletedAt),
        ),
      );
    return row;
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
}
