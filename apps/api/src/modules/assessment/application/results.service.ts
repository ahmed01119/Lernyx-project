import { HttpStatus, Injectable } from '@nestjs/common';
import type { ExamResults, MyResult, StudentExamMark } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';
import { shownOnPlatform } from '../../../common/request-context/request-context.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { AccountDirectory } from '../../identity/application/account-directory.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import {
  bands,
  byStudent,
  type FinishedAttempt,
  overview,
  questionShares,
} from '../domain/results.js';
import { ExamRepository } from '../infrastructure/exam.repository.js';
import type { ExamAttemptRow } from '../infrastructure/exam.schema.js';
import { ResultsRepository } from '../infrastructure/results.repository.js';
import { AttemptsService } from './attempts.service.js';

/** Results lists across teachers stop here. */
const MY_RESULTS_MAX = 300;

/**
 * Results (M3.3b): per exam for the teacher, per student for the team, and the student's own
 * across teachers. The best attempt of each student counts (D87 decision 2). Attempts whose time
 * ran out are closed first, so they are counted. Permissions are checked by the controllers.
 */
@Injectable()
export class ResultsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ResultsRepository,
    private readonly exams: ExamRepository,
    private readonly attempts: AttemptsService,
    private readonly items: OutlineItems,
    private readonly holdings: AccessLookup,
    private readonly accounts: AccountDirectory,
  ) {}

  async exam(examId: string): Promise<ExamResults> {
    return this.database.transaction(async (tx) => {
      const found = await this.items.exam(tx, examId);
      const exam = found && (await this.exams.findExam(tx, examId));
      if (!found || !exam) throw new AppError('EXAM_NOT_FOUND', HttpStatus.NOT_FOUND);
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
      this.marks(tx, await this.repo.finishedOfStudent(tx, studentUserId)),
    );
  }

  /** The signed-in student's marks with every teacher (on a teacher's own platform, theirs). */
  async mine(): Promise<MyResult[]> {
    const userId = currentUserId();
    return this.database.transaction(
      async (tx) => {
        const rows = (await this.repo.finishedOfStudent(tx, userId))
          .filter((r) => shownOnPlatform(r.workspaceId))
          .slice(0, MY_RESULTS_MAX);
        const results: MyResult[] = [];
        for (const workspaceId of new Set(rows.map((r) => r.workspaceId))) {
          const teacher = await this.items.workspaceById(tx, workspaceId);
          if (!teacher) continue;
          // Titles and settings belong to the teacher's workspace: read in its scope.
          await setWorkspaceScope(tx, workspaceId);
          const marks = await this.marks(
            tx,
            rows.filter((r) => r.workspaceId === workspaceId),
          );
          results.push(
            ...marks.map((m) => ({ ...m, teacher: { slug: teacher.slug, name: teacher.name } })),
          );
        }
        return results.sort((a, b) => b.lastSubmittedAt.localeCompare(a.lastSubmittedAt));
      },
      { userId },
    );
  }

  private async marks(tx: Tx, rows: ExamAttemptRow[]): Promise<StudentExamMark[]> {
    const examIds = [...new Set(rows.map((r) => r.examId))];
    const titles = await this.items.examTitles(tx, examIds);
    const settings = new Map((await this.exams.findExams(tx, examIds)).map((e) => [e.lessonId, e]));
    const marks: StudentExamMark[] = [];
    for (const examId of examIds) {
      const title = titles.get(examId);
      const exam = settings.get(examId);
      if (!title || !exam) continue;
      const [s] = byStudent(
        rows.filter((r) => r.examId === examId).map(finishedOf),
        exam.passPercent,
      );
      marks.push({
        examId,
        title: title.title,
        course: { id: title.courseId, title: title.courseTitle },
        best: s.best.score,
        maxScore: s.best.maxScore,
        attempts: s.attempts,
        pendingEssays: s.best.pendingEssays,
        passed: s.passed,
        lastSubmittedAt: s.lastSubmittedAt.toISOString(),
        bestAttemptId: s.best.id,
      });
    }
    return marks.sort((a, b) => b.lastSubmittedAt.localeCompare(a.lastSubmittedAt));
  }
}

function finishedOf(r: ExamAttemptRow): FinishedAttempt {
  return {
    id: r.id,
    studentUserId: r.studentUserId,
    score: r.score ?? 0,
    maxScore: r.maxScore ?? 0,
    pendingEssays: r.pendingEssays,
    awayCount: r.awayCount,
    submittedAt: r.submittedAt!,
    questionOrder: r.questionOrder,
  };
}
