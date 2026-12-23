import { Global, Module } from '@nestjs/common';
import { EXAM_ITEMS } from '../content/application/exam-items.port.js';
import { PublicPageModule } from '../public-page/public-page.module.js';
import { ExamItemsAdapter } from './application/exam-items.adapter.js';
import { AssignmentRepository } from './infrastructure/assignment.repository.js';
import { ExamRepository } from './infrastructure/exam.repository.js';

/**
 * Global so the content module can show and remove exams and assignments in a course outline
 * without importing the assessment module, which depends on it (no cycle).
 */
@Global()
@Module({
  imports: [PublicPageModule],
  providers: [
    ExamRepository,
    AssignmentRepository,
    ExamItemsAdapter,
    { provide: EXAM_ITEMS, useExisting: ExamItemsAdapter },
  ],
  exports: [ExamRepository, AssignmentRepository, ExamItemsAdapter, EXAM_ITEMS],
})
export class ExamItemsModule {}
