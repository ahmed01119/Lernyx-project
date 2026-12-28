import { Global, Injectable, Module } from '@nestjs/common';
import type { Tx } from '../../database/database.service.js';
import {
  TEACHING_USAGE,
  type TaughtCourse,
  type TeachingUsage,
} from '../workspaces/application/teaching-usage.port.js';
import { ContentRepository } from './infrastructure/content.repository.js';

/** The courses each of a center's teachers is linked to (M5.2), for the teachers page. */
@Injectable()
export class CourseTeachingLookup implements TeachingUsage {
  constructor(private readonly repo: ContentRepository) {}

  coursesOf(tx: Tx, teacherUserIds: string[]): Promise<Map<string, TaughtCourse[]>> {
    return this.repo.coursesOfTeachers(tx, teacherUserIds);
  }

  coursesById(tx: Tx, courseIds: string[]): Promise<Map<string, TaughtCourse>> {
    return this.repo.coursesById(tx, courseIds);
  }

  recentCourses(tx: Tx, limit: number): Promise<TaughtCourse[]> {
    return this.repo.recentCourses(tx, limit);
  }
}

/** Global so the workspaces module can list a teacher's courses without importing content. */
@Global()
@Module({
  providers: [
    ContentRepository,
    CourseTeachingLookup,
    { provide: TEACHING_USAGE, useExisting: CourseTeachingLookup },
  ],
  exports: [TEACHING_USAGE],
})
export class CourseTeachingModule {}
