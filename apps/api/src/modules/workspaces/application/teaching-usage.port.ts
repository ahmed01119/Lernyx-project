import type { Tx } from '../../../database/database.service.js';

export const TEACHING_USAGE = Symbol('TEACHING_USAGE');

/** A course a center's teacher is linked to (M5.2, R3). */
export interface TaughtCourse {
  id: string;
  title: string;
  status: string;
}

/**
 * The courses of the scoped center each teacher is linked to, for the teachers page. Provided by
 * the content module through a global module (also used by the centers module), so workspaces does not import content.
 */
export interface TeachingUsage {
  coursesOf(tx: Tx, teacherUserIds: string[]): Promise<Map<string, TaughtCourse[]>>;
  /** Courses of the scoped workspace by id, not deleted (M5.3: a group free with a course). */
  coursesById(tx: Tx, courseIds: string[]): Promise<Map<string, TaughtCourse>>;
  /** The newest courses of the scoped workspace, not deleted, for a picker (M5.3). */
  recentCourses(tx: Tx, limit: number): Promise<TaughtCourse[]>;
}
