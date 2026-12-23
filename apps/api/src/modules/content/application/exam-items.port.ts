import type { AssignmentOutlineInfo, ExamOutlineInfo } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';

/**
 * What the course outline needs from exams (M3.1), implemented by the assessment module, which
 * owns their tables. Every method runs in the caller's transaction, scoped to the workspace.
 */
export const EXAM_ITEMS = Symbol('EXAM_ITEMS');

export interface ExamItems {
  /** The settings of a new exam or assignment item (M3.5), with the defaults. */
  create(
    tx: Tx,
    item: { lessonId: string; workspaceId: string; kind: 'EXAM' | 'ASSIGNMENT' },
  ): Promise<void>;
  /**
   * Which of these items students cannot take yet: exams and questions assignments (M3.5b)
   * without questions. They are left out of what students see.
   */
  empty(tx: Tx, lessonIds: string[]): Promise<Set<string>>;
  /** Question count, points and time of these items that are exams. */
  summaries(tx: Tx, lessonIds: string[]): Promise<Map<string, ExamOutlineInfo>>;
  /** Type, due time and marks of these items that are assignments (M3.5). */
  assignmentSummaries(tx: Tx, lessonIds: string[]): Promise<Map<string, AssignmentOutlineInfo>>;
  /**
   * Which of these exams the student has finished (M3.4, D88): submitted, and with a pass mark,
   * reached it or still waiting for written answers to be marked. Assignments count once handed
   * in (M3.5).
   */
  finished(tx: Tx, userId: string, lessonIds: string[]): Promise<Set<string>>;
  /** Removes the questions of exams about to be deleted. Returns picture keys for `removeImages`. */
  release(tx: Tx, lessonIds: string[]): Promise<string[]>;
  /** The files handed in for assignments about to be deleted (M3.5a), to release with them. */
  handInFiles(tx: Tx, lessonIds: string[]): Promise<string[]>;
  /** Deletes the pictures after the commit. */
  removeImages(refs: string[]): Promise<void>;
}
