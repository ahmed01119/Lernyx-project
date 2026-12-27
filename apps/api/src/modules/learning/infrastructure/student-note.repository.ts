import { Injectable } from '@nestjs/common';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { type StudentNoteRow, studentNotes } from './followup.schema.js';

/** The team's private notes about a student (M4.4b). Queries name the workspace too. */
@Injectable()
export class StudentNoteRepository {
  /** Pinned first, then newest first. */
  list(tx: Tx, workspaceId: string, studentId: string): Promise<StudentNoteRow[]> {
    return tx
      .select()
      .from(studentNotes)
      .where(
        and(eq(studentNotes.workspaceId, workspaceId), eq(studentNotes.studentUserId, studentId)),
      )
      .orderBy(desc(studentNotes.pinned), desc(studentNotes.createdAt), desc(studentNotes.id));
  }

  async count(tx: Tx, workspaceId: string, studentId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(studentNotes)
      .where(
        and(eq(studentNotes.workspaceId, workspaceId), eq(studentNotes.studentUserId, studentId)),
      );
    return row?.n ?? 0;
  }

  async find(tx: Tx, workspaceId: string, studentId: string, id: string) {
    const [row] = await tx
      .select()
      .from(studentNotes)
      .where(
        and(
          eq(studentNotes.workspaceId, workspaceId),
          eq(studentNotes.studentUserId, studentId),
          eq(studentNotes.id, id),
        ),
      )
      .for('update');
    return row;
  }

  async insert(
    tx: Tx,
    data: Pick<StudentNoteRow, 'workspaceId' | 'studentUserId' | 'authorUserId' | 'body'>,
  ): Promise<StudentNoteRow> {
    const [row] = await tx.insert(studentNotes).values(data).returning();
    return row;
  }

  async update(
    tx: Tx,
    id: string,
    change: Partial<Pick<StudentNoteRow, 'body' | 'pinned'>> & { edited?: boolean },
  ): Promise<StudentNoteRow> {
    const { edited, ...rest } = change;
    const [row] = await tx
      .update(studentNotes)
      .set({ ...rest, ...(edited ? { editedAt: sql`now()` } : {}) })
      .where(eq(studentNotes.id, id))
      .returning();
    return row;
  }

  async remove(tx: Tx, id: string): Promise<void> {
    await tx.delete(studentNotes).where(eq(studentNotes.id, id));
  }

  /** Serialises new notes for one student, so two at once cannot pass the limit. */
  async lock(tx: Tx, workspaceId: string, studentId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`notes:${workspaceId}:${studentId}`}, 0))`,
    );
  }
}
