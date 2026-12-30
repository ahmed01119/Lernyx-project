import type {
  AssignmentOutlineInfo,
  ExamOutlineInfo,
  LessonKind,
  LiveOutlineInfo,
} from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';

/**
 * What the course outline needs from its items other than lessons: exams (M3.1), assignments (M3.5)
 * and live classes (M7.1). Implemented by the assessment module, over the tables of each. Every method runs in the caller's transaction, scoped to the workspace.
 */
export const EXAM_ITEMS = Symbol('EXAM_ITEMS');

export interface ExamItems {
  /** The settings of a new item, with the defaults. */
  create(
    tx: Tx,
    item: { lessonId: string; workspaceId: string; kind: Exclude<LessonKind, 'LESSON'> },
  ): Promise<void>;
  /**
   * Which of these items students cannot take yet: exams and questions assignments (M3.5b)
   * without questions, and live classes without a time. They are left out of what students see.
   */
  empty(tx: Tx, lessonIds: string[]): Promise<Set<string>>;
  /** Question count, points and time of these items that are exams. */
  summaries(tx: Tx, lessonIds: string[]): Promise<Map<string, ExamOutlineInfo>>;
  /** Type, due time and marks of these items that are assignments (M3.5). */
  assignmentSummaries(tx: Tx, lessonIds: string[]): Promise<Map<string, AssignmentOutlineInfo>>;
  /** Time and state of these items that are live classes (M7.1). */
  liveSummaries(tx: Tx, lessonIds: string[]): Promise<Map<string, LiveOutlineInfo>>;
  /** The meeting room is set up, so live classes may be added. */
  readonly liveReady: boolean;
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
