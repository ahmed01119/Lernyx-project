import type { ExamOutlineInfo } from '@edu/shared';
import type { Tx } from '../../../database/database.service.js';

/**
 * What the course outline needs from exams (M3.1), implemented by the assessment module, which
 * owns their tables. Every method runs in the caller's transaction, scoped to the workspace.
 */
export const EXAM_ITEMS = Symbol('EXAM_ITEMS');

export interface ExamItems {
  /** The settings of a new exam item, with the defaults. */
  create(tx: Tx, item: { lessonId: string; workspaceId: string }): Promise<void>;
  /** Question count, points and time of these items that are exams. */
  summaries(tx: Tx, lessonIds: string[]): Promise<Map<string, ExamOutlineInfo>>;
  /** Removes the questions of exams about to be deleted. Returns picture keys for `removeImages`. */
  release(tx: Tx, lessonIds: string[]): Promise<string[]>;
  /** Deletes the pictures after the commit. */
  removeImages(refs: string[]): Promise<void>;
}
