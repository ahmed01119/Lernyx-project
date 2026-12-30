import { Injectable } from '@nestjs/common';
import { and, eq, lt } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { studentSummaries, type StudentSummaryRow } from './followup.schema.js';

/** Summaries of students (M10.2). Runs in the caller's transaction. */
@Injectable()
export class SummaryRepository {
  async find(
    tx: Tx,
    workspaceId: string,
    studentUserId: string,
    courseId: string,
  ): Promise<StudentSummaryRow | undefined> {
    const [row] = await tx
      .select()
      .from(studentSummaries)
      .where(
        and(
          eq(studentSummaries.workspaceId, workspaceId),
          eq(studentSummaries.studentUserId, studentUserId),
          eq(studentSummaries.courseId, courseId),
        ),
      );
    return row;
  }

  /** Takes the place of the one before. */
  async save(tx: Tx, row: StudentSummaryRow): Promise<void> {
    const { words, factsKey, byUserId, writtenAt } = row;
    await tx
      .insert(studentSummaries)
      .values(row)
      .onConflictDoUpdate({
        target: [studentSummaries.studentUserId, studentSummaries.courseId],
        set: { words, factsKey, byUserId, writtenAt },
      });
  }

  /** Across workspaces, in the platform scope. */
  async removeBefore(tx: Tx, before: Date): Promise<number> {
    const rows = await tx
      .delete(studentSummaries)
      .where(lt(studentSummaries.writtenAt, before))
      .returning({ id: studentSummaries.studentUserId });
    return rows.length;
  }
}
