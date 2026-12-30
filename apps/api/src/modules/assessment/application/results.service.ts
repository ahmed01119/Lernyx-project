import { HttpStatus, Injectable } from '@nestjs/common';
import type { ExamResults, MyResult, StudentExamMark } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService } from '../../../database/database.service.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { bands, byStudent, overview, questionShares } from '../domain/results.js';
import { isLate } from '../domain/hand-in-file.js';
import { AssignmentRepository } from '../infrastructure/assignment.repository.js';
import { ExamRepository } from '../infrastructure/exam.repository.js';
import { ResultsRepository } from '../infrastructure/results.repository.js';
import { AttemptsService } from './attempts.service.js';
import { finishedOf, StudentMarks } from './student-marks.js';

/**
 * Results (M3.3b): per exam for the teacher, per student for the team, and the student's own
 * across teachers. The best attempt of each student counts (D87 decision 2). A questions
 * assignment has results like an exam; marks per student list assignments too (M3.5b), and a
 * student sees a questions assignment's mark after its due time (D90). Attempts whose time
 * ran out are closed first, so they are counted. Permissions are checked by the controllers.
 */
@Injectable()
export class ResultsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ResultsRepository,
    private readonly exams: ExamRepository,
    private readonly assignments: AssignmentRepository,
    private readonly attempts: AttemptsService,
    private readonly studentMarks: StudentMarks,
    private readonly items: OutlineItems,
    private readonly holdings: AccessLookup,
    private readonly accounts: AccountDirectory,
  ) {}

  async exam(examId: string): Promise<ExamResults> {
    return this.database.transaction(async (tx) => {
      const found = await this.items.questioned(tx, examId);
      const exam = found && (await this.exams.findExam(tx, examId));
      if (!found || !exam) throw new AppError('EXAM_NOT_FOUND', HttpStatus.NOT_FOUND);
      const dueAt =
        found.item.kind === 'ASSIGNMENT'
          ? ((await this.assignments.findAssignment(tx, examId))?.dueAt ?? null)
          : null;
      await this.attempts.closeExpiredOf(tx, examId, await this.repo.expiredOpen(tx, examId));
      const finished = (await this.repo.finishedOf(tx, examId)).map(finishedOf);
      const students = byStudent(finished, exam.passPercent);
      const placed = await this.exams.placed(tx, examId);
      const shares = questionShares(
        placed.map((p) => ({ id: p.question.id, points: p.placement.points })),
        finished,
        await this.repo.marksOf(
          tx,
          finished.map((a) => a.id),
        ),
      );
      const sat = new Set(students.map((s) => s.studentUserId));
      const notSat = (
        await this.holdings.holders(tx, { kind: 'COURSE', id: found.course.id })
      ).filter((id) => !sat.has(id));
      const people = await this.accounts.findMany(tx, [...sat, ...notSat]);
      const name = (id: string) => people.get(id)?.fullName ?? '';
      return {
        examId,
        title: found.item.title,
        courseId: found.course.id,
        courseTitle: found.course.title,
        totalPoints: placed.reduce((sum, p) => sum + p.placement.points, 0),
        passPercent: exam.passPercent,
        sat: students.length,
        attempts: finished.length,
        ...overview(students),
        passedCount:
          exam.passPercent === null ? null : students.filter((s) => s.passed === true).length,
        pendingEssays: students.reduce((sum, s) => sum + s.best.pendingEssays, 0),
        bands: bands(students),
        questions: placed.map((p) => ({
          id: p.question.id,
          body: p.question.body,
          kind: p.question.kind,
          points: p.placement.points,
          percent: shares.get(p.question.id)?.percent ?? null,
          counted: shares.get(p.question.id)?.counted ?? 0,
        })),
        students: students.map((s) => ({
          student: { id: s.studentUserId, name: name(s.studentUserId) },
          attempts: s.attempts,
          best: s.best.score,
          maxScore: s.best.maxScore,
          pendingEssays: s.best.pendingEssays,
          passed: s.passed,
          lastSubmittedAt: s.lastSubmittedAt.toISOString(),
          awayCount: s.awayCount,
          bestAttemptId: s.best.id,
          late: isLate(dueAt, s.lastSubmittedAt),
        })),
        notSat: notSat
          .map((id) => ({ id, name: name(id) }))
          .sort((a, b) => a.name.localeCompare(b.name, 'ar')),
      };
    });
  }

  /** A student's marks in this workspace, newest first. */
  async student(studentUserId: string): Promise<StudentExamMark[]> {
    return this.database.transaction(async (tx) =>
      this.studentMarks.marks(
        tx,
        await this.repo.finishedOfStudent(tx, studentUserId),
        await this.assignments.handInsOfStudent(tx, studentUserId),
        false,
      ),
    );
  }

  /** The signed-in student's marks with every teacher (on a teacher's own platform, theirs). */
  mine(): Promise<MyResult[]> {
    return this.studentMarks.everywhere(currentUserId());
  }
}
