import { Injectable } from '@nestjs/common';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { lessons } from '../../content/infrastructure/content.schema.js';
import { type ExtraAttemptRow, extraAttempts } from './exam.schema.js';

/** Extra attempts for one student (M4.4b). Written once, never changed. */
@Injectable()
export class ExtraAttemptRepository {
  /** A student's extra attempts at one exam (read in the student's own scope too). */
  of(tx: Tx, examId: string, studentId: string): Promise<ExtraAttemptRow[]> {
    return tx
      .select()
      .from(extraAttempts)
      .where(and(eq(extraAttempts.examId, examId), eq(extraAttempts.studentUserId, studentId)));
  }

  async insert(
    tx: Tx,
    data: Pick<
      ExtraAttemptRow,
      | 'workspaceId'
      | 'examId'
      | 'studentUserId'
      | 'attempts'
      | 'closesAt'
      | 'reason'
      | 'grantedByUserId'
    >,
  ): Promise<ExtraAttemptRow> {
    const [row] = await tx.insert(extraAttempts).values(data).returning();
    return row;
  }

  /** Everything given to a student in the workspace, newest first, with the exam's title. */
  ofStudent(tx: Tx, workspaceId: string, studentId: string) {
    return tx
      .select({ row: extraAttempts, title: lessons.title, courseId: lessons.courseId })
      .from(extraAttempts)
      .innerJoin(lessons, eq(lessons.id, extraAttempts.examId))
      .where(
        and(eq(extraAttempts.workspaceId, workspaceId), eq(extraAttempts.studentUserId, studentId)),
      )
      .orderBy(desc(extraAttempts.createdAt))
      .limit(50);
  }

  /** Serialises grants for one student and exam, so two at once cannot pass the limit. */
  async lock(tx: Tx, examId: string, studentId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`extra:${examId}:${studentId}`}, 0))`,
    );
  }
}
