import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, inArray, isNull, max, sql, sum } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { bookBundles } from './book.schema.js';
import { lessons } from './content.schema.js';
import { lessonMedia, type MediaAssetRow, mediaAssets } from './media.schema.js';

/** Data access for media and lesson links. Both tables are row-level secured by workspace. */
@Injectable()
export class MediaRepository {
  async insertAsset(
    tx: Tx,
    data: Pick<
      MediaAssetRow,
      | 'workspaceId'
      | 'kind'
      | 'provider'
      | 'providerRef'
      | 'fileName'
      | 'contentType'
      | 'sizeBytes'
      | 'createdByUserId'
    >,
  ): Promise<MediaAssetRow> {
    const [row] = await tx.insert(mediaAssets).values(data).returning();
    return row;
  }

  /**
   * Whether a center teacher may use this file (M5.3): it belongs to a lesson of one of their
   * courses, or is the file (of any edition) or sample of a book that goes with one.
   */
  async teacherMayUse(tx: Tx, assetId: string, teacherUserId: string): Promise<boolean> {
    const result = await tx.execute<{ ok: boolean }>(sql`
      select exists (
        select 1 from lesson_media lm
          join lessons l on l.id = lm.lesson_id
          join course_teachers ct on ct.course_id = l.course_id
          where lm.media_asset_id = ${assetId} and ct.teacher_user_id = ${teacherUserId}
        union all
        select 1 from books b
          join book_courses bc on bc.book_id = b.id
          join course_teachers ct on ct.course_id = bc.course_id
          where (b.file_asset_id = ${assetId} or b.sample_asset_id = ${assetId})
            and ct.teacher_user_id = ${teacherUserId}
        union all
        select 1 from book_editions be
          join book_courses bc on bc.book_id = be.book_id
          join course_teachers ct on ct.course_id = bc.course_id
          where be.file_asset_id = ${assetId} and ct.teacher_user_id = ${teacherUserId}
      ) as ok`);
    return result.rows[0]?.ok ?? false;
  }

  async findAsset(tx: Tx, id: string): Promise<MediaAssetRow | undefined> {
    const [row] = await tx
      .select()
      .from(mediaAssets)
      .where(and(eq(mediaAssets.id, id), isNull(mediaAssets.deletedAt)));
    return row;
  }

  async updateAsset(
    tx: Tx,
    id: string,
    data: Partial<Pick<MediaAssetRow, 'status' | 'durationSeconds' | 'readyAt' | 'sizeBytes'>>,
  ): Promise<MediaAssetRow> {
    const [row] = await tx.update(mediaAssets).set(data).where(eq(mediaAssets.id, id)).returning();
    return row;
  }

  /** Bytes held by the workspace's files, uploads in progress included. */
  async usedBytes(tx: Tx, workspaceId: string): Promise<number> {
    const [row] = await tx
      .select({ total: sum(mediaAssets.sizeBytes) })
      .from(mediaAssets)
      .where(and(eq(mediaAssets.workspaceId, workspaceId), isNull(mediaAssets.deletedAt)));
    return Number(row?.total ?? 0);
  }

  // ---- Lesson links ----

  async link(
    tx: Tx,
    data: { workspaceId: string; lessonId: string; mediaAssetId: string },
  ): Promise<void> {
    const [last] = await tx
      .select({ position: max(lessonMedia.position) })
      .from(lessonMedia)
      .where(eq(lessonMedia.lessonId, data.lessonId));
    await tx.insert(lessonMedia).values({ ...data, position: (last?.position ?? -1) + 1 });
  }

  async countForLesson(tx: Tx, lessonId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(lessonMedia)
      .where(eq(lessonMedia.lessonId, lessonId));
    return row?.n ?? 0;
  }

  /** The lesson (and its course) a file is attached to. */
  async lessonOf(
    tx: Tx,
    mediaAssetId: string,
  ): Promise<{ lessonId: string; courseId: string } | undefined> {
    const [row] = await tx
      .select({ lessonId: lessonMedia.lessonId, courseId: lessons.courseId })
      .from(lessonMedia)
      .innerJoin(lessons, eq(lessons.id, lessonMedia.lessonId))
      .where(eq(lessonMedia.mediaAssetId, mediaAssetId));
    return row;
  }

  /** Live media of these lessons, in each lesson's order. */
  async forLessons(
    tx: Tx,
    lessonIds: string[],
  ): Promise<{ lessonId: string; asset: MediaAssetRow }[]> {
    if (lessonIds.length === 0) return [];
    return tx
      .select({ lessonId: lessonMedia.lessonId, asset: mediaAssets })
      .from(lessonMedia)
      .innerJoin(mediaAssets, eq(mediaAssets.id, lessonMedia.mediaAssetId))
      .where(and(inArray(lessonMedia.lessonId, lessonIds), isNull(mediaAssets.deletedAt)))
      .orderBy(asc(lessonMedia.position), asc(lessonMedia.id));
  }

  /**
   * Removes files: unlinks them and marks them deleted. Returns their storage keys, to delete the
   * bytes once the transaction has committed.
   */
  async release(tx: Tx, mediaAssetIds: string[]): Promise<string[]> {
    if (mediaAssetIds.length === 0) return [];
    await tx.delete(lessonMedia).where(inArray(lessonMedia.mediaAssetId, mediaAssetIds));
    const rows = await tx
      .update(mediaAssets)
      .set({ deletedAt: sql`now()` })
      .where(and(inArray(mediaAssets.id, mediaAssetIds), isNull(mediaAssets.deletedAt)))
      .returning({ ref: mediaAssets.providerRef });
    // What was made from them goes too (a book's separate pages, M2.4b).
    const made = await tx
      .delete(bookBundles)
      .where(inArray(bookBundles.mediaAssetId, mediaAssetIds))
      .returning({ ref: bookBundles.ref });
    return [...rows, ...made].map((r) => r.ref);
  }
}
