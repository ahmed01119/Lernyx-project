import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, type SQL, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type AssignmentRow,
  assignments,
  examAttempts,
  type HandInFileRow,
  handInFiles,
  type HandInRow,
  handIns,
} from './exam.schema.js';

type AssignmentSettings = Partial<
  Pick<AssignmentRow, 'type' | 'maxScore' | 'dueAt' | 'acceptLate' | 'version'>
>;

export interface HandInCounts {
  total: number;
  waiting: number;
  marked: number;
  late: number;
}

export interface HandInFilter {
  assignmentId?: string;
  state: 'pending' | 'marked';
}

/**
 * Data access for assignments and hand-ins (M3.5a). Every table is row-level secured: methods
 * expect the transaction to be scoped to the teacher's workspace.
 */
@Injectable()
export class AssignmentRepository {
  async insertAssignment(tx: Tx, data: { lessonId: string; workspaceId: string }): Promise<void> {
    await tx.insert(assignments).values(data);
  }

  async findAssignment(tx: Tx, lessonId: string): Promise<AssignmentRow | undefined> {
    const [row] = await tx.select().from(assignments).where(eq(assignments.lessonId, lessonId));
    return row;
  }

  async findAssignments(tx: Tx, lessonIds: string[]): Promise<AssignmentRow[]> {
    if (!lessonIds.length) return [];
    return tx.select().from(assignments).where(inArray(assignments.lessonId, lessonIds));
  }

  async updateAssignment(
    tx: Tx,
    lessonId: string,
    data: AssignmentSettings,
  ): Promise<AssignmentRow> {
    const [row] = await tx
      .update(assignments)
      .set(data)
      .where(eq(assignments.lessonId, lessonId))
      .returning();
    return row;
  }

  /** Hand-ins of each assignment: all, waiting, marked and late. */
  async counts(tx: Tx, lessonIds: string[]): Promise<Map<string, HandInCounts>> {
    if (!lessonIds.length) return new Map();
    const rows = await tx
      .select({
        id: handIns.assignmentId,
        total: count(),
        waiting: sql<number>`count(*) filter (where ${handIns.markedAt} is null)`.mapWith(Number),
        late: sql<number>`count(*) filter (where ${handIns.late})`.mapWith(Number),
      })
      .from(handIns)
      .where(inArray(handIns.assignmentId, lessonIds))
      .groupBy(handIns.assignmentId);
    return new Map(
      rows.map((r) => [
        r.id,
        { total: r.total, waiting: r.waiting, marked: r.total - r.waiting, late: r.late },
      ]),
    );
  }

  /**
   * Sent answers of each questions assignment (M3.5b): one attempt per student. Waiting: with
   * written answers to mark; late: sent after the due time.
   */
  async answerCounts(tx: Tx, lessonIds: string[]): Promise<Map<string, HandInCounts>> {
    if (!lessonIds.length) return new Map();
    const rows = await tx
      .select({
        id: examAttempts.examId,
        total: count(),
        waiting: sql<number>`count(*) filter (where ${examAttempts.pendingEssays} > 0)`.mapWith(
          Number,
        ),
        late: sql<number>`count(*) filter (where ${examAttempts.submittedAt} > ${assignments.dueAt})`.mapWith(
          Number,
        ),
      })
      .from(examAttempts)
      .innerJoin(assignments, eq(assignments.lessonId, examAttempts.examId))
      .where(and(inArray(examAttempts.examId, lessonIds), isNotNull(examAttempts.submittedAt)))
      .groupBy(examAttempts.examId);
    return new Map(
      rows.map((r) => [
        r.id,
        { total: r.total, waiting: r.waiting, marked: r.total - r.waiting, late: r.late },
      ]),
    );
  }

  /** Whether anything is handed in for the assignment: a file, or answers begun (M3.5b). */
  async hasWork(tx: Tx, lessonId: string): Promise<boolean> {
    const [handIn] = await tx
      .select({ id: handIns.id })
      .from(handIns)
      .where(eq(handIns.assignmentId, lessonId))
      .limit(1);
    if (handIn) return true;
    const [attempt] = await tx
      .select({ id: examAttempts.id })
      .from(examAttempts)
      .where(eq(examAttempts.examId, lessonId))
      .limit(1);
    return !!attempt;
  }

  // ---- Hand-ins ----

  /** Serialises sending per student and assignment: two tabs never make two hand-ins. */
  async lockStudent(tx: Tx, assignmentId: string, userId: string): Promise<void> {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`hand-in:${assignmentId}:${userId}`}, 0))`,
    );
  }

  async handInOf(tx: Tx, assignmentId: string, userId: string): Promise<HandInRow | undefined> {
    const [row] = await tx
      .select()
      .from(handIns)
      .where(and(eq(handIns.assignmentId, assignmentId), eq(handIns.studentUserId, userId)));
    return row;
  }

  /** Which of these assignments the student has handed in. */
  async handedIn(tx: Tx, userId: string, lessonIds: string[]): Promise<string[]> {
    if (!lessonIds.length) return [];
    const rows = await tx
      .select({ id: handIns.assignmentId })
      .from(handIns)
      .where(and(eq(handIns.studentUserId, userId), inArray(handIns.assignmentId, lessonIds)));
    return rows.map((r) => r.id);
  }

  /** A student's hand-ins in the scope (the teacher's workspace, or the student's own). */
  async handInsOfStudent(tx: Tx, userId: string): Promise<HandInRow[]> {
    return tx
      .select()
      .from(handIns)
      .where(eq(handIns.studentUserId, userId))
      .orderBy(desc(handIns.submittedAt));
  }

  /** One hand-in, locked for marking. */
  async findHandIn(tx: Tx, id: string, lock = false): Promise<HandInRow | undefined> {
    const query = tx.select().from(handIns).where(eq(handIns.id, id));
    const [row] = lock ? await query.for('update') : await query;
    return row;
  }

  async insertHandIn(
    tx: Tx,
    data: Pick<
      HandInRow,
      'workspaceId' | 'assignmentId' | 'studentUserId' | 'submittedAt' | 'late'
    >,
  ): Promise<HandInRow> {
    const [row] = await tx.insert(handIns).values(data).returning();
    return row;
  }

  async updateHandIn(
    tx: Tx,
    id: string,
    data: Partial<
      Pick<
        HandInRow,
        | 'submittedAt'
        | 'late'
        | 'sends'
        | 'score'
        | 'note'
        | 'markedByUserId'
        | 'markedAt'
        | 'version'
      >
    >,
  ): Promise<HandInRow> {
    const [row] = await tx.update(handIns).set(data).where(eq(handIns.id, id)).returning();
    return row;
  }

  // ---- Files ----

  async filesOf(tx: Tx, handInIds: string[]): Promise<HandInFileRow[]> {
    if (!handInIds.length) return [];
    return tx
      .select()
      .from(handInFiles)
      .where(inArray(handInFiles.handInId, handInIds))
      .orderBy(asc(handInFiles.position), asc(handInFiles.id));
  }

  async addFiles(
    tx: Tx,
    rows: Pick<HandInFileRow, 'workspaceId' | 'handInId' | 'mediaAssetId' | 'position'>[],
  ): Promise<void> {
    if (rows.length) await tx.insert(handInFiles).values(rows);
  }

  /** Unlinks a hand-in's files; returns their file ids, to release them. */
  async removeFiles(tx: Tx, handInId: string): Promise<string[]> {
    const rows = await tx
      .delete(handInFiles)
      .where(eq(handInFiles.handInId, handInId))
      .returning({ id: handInFiles.mediaAssetId });
    return rows.map((r) => r.id);
  }

  /** File ids handed in for these assignments, to release them with the assignments. */
  async fileIdsOf(tx: Tx, lessonIds: string[]): Promise<string[]> {
    if (!lessonIds.length) return [];
    const rows = await tx
      .select({ id: handInFiles.mediaAssetId })
      .from(handInFiles)
      .innerJoin(handIns, eq(handIns.id, handInFiles.handInId))
      .where(inArray(handIns.assignmentId, lessonIds));
    return rows.map((r) => r.id);
  }

  /** The hand-in a file belongs to. */
  async fileById(tx: Tx, fileId: string): Promise<HandInFileRow | undefined> {
    const [row] = await tx.select().from(handInFiles).where(eq(handInFiles.id, fileId));
    return row;
  }

  // ---- The marking queue ----

  private where(filter: HandInFilter): SQL {
    const conditions: SQL[] = [
      filter.state === 'pending' ? isNull(handIns.markedAt) : isNotNull(handIns.markedAt),
    ];
    if (filter.assignmentId) conditions.push(eq(handIns.assignmentId, filter.assignmentId));
    return and(...conditions)!;
  }

  /** Waiting hand-ins oldest first, so nobody waits long; marked ones newest first. */
  async queue(
    tx: Tx,
    filter: HandInFilter & { limit: number; offset: number },
  ): Promise<HandInRow[]> {
    return tx
      .select()
      .from(handIns)
      .where(this.where(filter))
      .orderBy(
        ...(filter.state === 'pending'
          ? [asc(handIns.submittedAt), asc(handIns.id)]
          : [desc(handIns.markedAt), desc(handIns.id)]),
      )
      .limit(filter.limit)
      .offset(filter.offset);
  }

  async total(tx: Tx, filter: HandInFilter): Promise<number> {
    const [row] = await tx.select({ n: count() }).from(handIns).where(this.where(filter));
    return row?.n ?? 0;
  }

  /** Assignments with hand-ins waiting, and how many. */
  async waitingByAssignment(tx: Tx): Promise<{ assignmentId: string; pending: number }[]> {
    return tx
      .select({ assignmentId: handIns.assignmentId, pending: count() })
      .from(handIns)
      .where(isNull(handIns.markedAt))
      .groupBy(handIns.assignmentId);
  }
}
