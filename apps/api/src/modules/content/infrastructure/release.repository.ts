import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { courses, lessons } from './content.schema.js';

/** Items students can see that nobody was told about yet (M4.2 release watch). */
@Injectable()
export class ReleaseRepository {
  async unannounced(tx: Tx, limit: number) {
    return tx
      .select({
        id: lessons.id,
        title: lessons.title,
        kind: lessons.kind,
        courseId: lessons.courseId,
        courseTitle: courses.title,
        workspaceId: lessons.workspaceId,
      })
      .from(lessons)
      .innerJoin(courses, eq(courses.id, lessons.courseId))
      .where(
        and(
          isNull(lessons.announcedAt),
          eq(courses.status, 'PUBLISHED'),
          lte(courses.publishAt, sql`now()`),
          or(
            eq(lessons.visibility, 'WITH_COURSE'),
            and(eq(lessons.visibility, 'SCHEDULED'), lte(lessons.releaseAt, sql`now()`)),
          ),
        ),
      )
      .orderBy(asc(lessons.courseId), asc(lessons.position))
      .limit(limit);
  }

  async markAnnounced(tx: Tx, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await tx
      .update(lessons)
      .set({ announcedAt: sql`now()` })
      .where(inArray(lessons.id, ids));
  }
}
