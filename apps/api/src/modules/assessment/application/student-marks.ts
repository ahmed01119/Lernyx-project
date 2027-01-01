import { Injectable } from '@nestjs/common';
import type { MyResult, StudentExamMark } from '@edu/shared';
import { shownOnPlatform } from '../../../common/request-context/request-context.js';
import { DatabaseService, setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { byStudent, type FinishedAttempt } from '../domain/results.js';
import { assignmentRevealed } from '../domain/grading.js';
import { isLate } from '../domain/hand-in-file.js';
import { AssignmentRepository } from '../infrastructure/assignment.repository.js';
import { ExamRepository } from '../infrastructure/exam.repository.js';
import type { AssignmentRow, ExamAttemptRow, HandInRow } from '../infrastructure/exam.schema.js';
import { ResultsRepository } from '../infrastructure/results.repository.js';

/** Results lists across teachers stop here. */
const MY_RESULTS_MAX = 300;

/**
 * One student's marks, for the results pages, the parent's pages and the worker, which sends
 * parents the week's marks (M6.3).
 */
@Injectable()
export class StudentMarks {
  constructor(
    private readonly database: DatabaseService,
    private readonly repo: ResultsRepository,
    private readonly exams: ExamRepository,
    private readonly assignments: AssignmentRepository,
    private readonly items: OutlineItems,
  ) {}

  /** A student's marks with every teacher, as the student sees them; the caller checks who asks. */
  async everywhere(userId: string): Promise<MyResult[]> {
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
  async marks(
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

export function finishedOf(r: ExamAttemptRow): FinishedAttempt {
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
