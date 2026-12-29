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
import { assignmentRevealed } from '../domain/grading.js';
import { isLate } from '../domain/hand-in-file.js';
import { AssignmentRepository } from '../infrastructure/assignment.repository.js';
import { ExamRepository } from '../infrastructure/exam.repository.js';
import type { AssignmentRow, ExamAttemptRow, HandInRow } from '../infrastructure/exam.schema.js';
import { ResultsRepository } from '../infrastructure/results.repository.js';
import { AttemptsService } from './attempts.service.js';

/** Results lists across teachers stop here. */
const MY_RESULTS_MAX = 300;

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
      this.marks(
        tx,
        await this.repo.finishedOfStudent(tx, studentUserId),
        await this.assignments.handInsOfStudent(tx, studentUserId),
        false,
      ),
    );
  }

  /** The signed-in student's marks with every teacher (on a teacher's own platform, theirs). */
  mine(): Promise<MyResult[]> {
    return this.ofStudentEverywhere(currentUserId());
  }

  /** A student's marks with every teacher, as the student sees them; the caller checks who asks. */
  async ofStudentEverywhere(userId: string): Promise<MyResult[]> {
    return this.database.transaction(
      async (tx) => {
        const rows = (await this.repo.finishedOfStudent(tx, userId))
          .filter((r) => shownOnPlatform(r.workspaceId))
          .slice(0, MY_RESULTS_MAX);
        const handIns = (await this.assignments.handInsOfStudent(tx, userId))
          .filter((r) => shownOnPlatform(r.workspaceId))
          .slice(0, MY_RESULTS_MAX);
        const results: MyResult[] = [];
        const workspaces = new Set([...rows, ...handIns].map((r) => r.workspaceId));
        for (const workspaceId of workspaces) {
          const teacher = await this.items.workspaceById(tx, workspaceId);
          if (!teacher) continue;
          // Titles and settings belong to the teacher's workspace: read in its scope.
          await setWorkspaceScope(tx, workspaceId);
          const marks = await this.marks(
            tx,
            rows.filter((r) => r.workspaceId === workspaceId),
            handIns.filter((r) => r.workspaceId === workspaceId),
            true,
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

  /**
   * Marks of exams and assignments. `forStudent`: a questions assignment's mark is held back
   * until its due time.
   */
  private async marks(
    tx: Tx,
    rows: ExamAttemptRow[],
    handIns: HandInRow[],
    forStudent: boolean,
  ): Promise<StudentExamMark[]> {
    const examIds = [...new Set(rows.map((r) => r.examId))];
    const titles = await this.items.examTitles(tx, [
      ...examIds,
      ...handIns.map((h) => h.assignmentId),
    ]);
    const settings = new Map((await this.exams.findExams(tx, examIds)).map((e) => [e.lessonId, e]));
    const assignments = new Map(
      (
        await this.assignments.findAssignments(tx, [
          ...examIds.filter((id) => titles.get(id)?.kind === 'ASSIGNMENT'),
          ...handIns.map((h) => h.assignmentId),
        ])
      ).map((a) => [a.lessonId, a]),
    );
    const now = new Date();
    const marks: StudentExamMark[] = [];
    for (const examId of examIds) {
      const title = titles.get(examId);
      const exam = settings.get(examId);
      if (!title || !exam) continue;
      const assignment = assignments.get(examId);
      if (title.kind === 'ASSIGNMENT' && assignment?.type !== 'QUESTIONS') continue;
      const [s] = byStudent(
        rows.filter((r) => r.examId === examId).map(finishedOf),
        assignment ? null : exam.passPercent,
      );
      const hidden = !!assignment && forStudent && !assignmentRevealed(assignment.dueAt, now);
      marks.push({
        examId,
        kind: title.kind,
        title: title.title,
        course: { id: title.courseId, title: title.courseTitle },
        best: hidden ? null : s.best.score,
        maxScore: s.best.maxScore,
        // A questions assignment has one attempt; its number counts the sends.
        attempts: assignment ? rows.find((r) => r.examId === examId)!.number : s.attempts,
        pendingEssays: hidden ? 0 : s.best.pendingEssays,
        passed: s.passed,
        lastSubmittedAt: s.lastSubmittedAt.toISOString(),
        bestAttemptId: s.best.id,
        late: assignment ? isLate(assignment.dueAt, s.lastSubmittedAt) : false,
        hiddenUntil: hidden ? (assignment.dueAt?.toISOString() ?? null) : null,
      });
    }
    for (const h of handIns) {
      const title = titles.get(h.assignmentId);
      const assignment = assignments.get(h.assignmentId);
      if (!title || !assignment) continue;
      marks.push(handInMark(h, assignment, title));
    }
    return marks.sort((a, b) => b.lastSubmittedAt.localeCompare(a.lastSubmittedAt));
  }
}

function handInMark(
  h: HandInRow,
  assignment: AssignmentRow,
  title: { title: string; courseId: string; courseTitle: string },
): StudentExamMark {
  return {
    examId: h.assignmentId,
    kind: 'ASSIGNMENT',
    title: title.title,
    course: { id: title.courseId, title: title.courseTitle },
    best: h.score,
    maxScore: assignment.maxScore,
    attempts: h.sends,
    pendingEssays: h.markedAt ? 0 : 1,
    passed: null,
    lastSubmittedAt: h.submittedAt.toISOString(),
    bestAttemptId: null,
    late: h.late,
    hiddenUntil: null,
  };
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
