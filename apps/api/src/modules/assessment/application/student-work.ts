import { Injectable } from '@nestjs/common';
import { PERFORMANCE_LIMITS } from '@edu/shared';
import { and, eq, gt, isNotNull, isNull, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { lessons } from '../../content/infrastructure/content.schema.js';
import { assignmentRevealed, isRevealed } from '../domain/grading.js';
import { assignments, examAttempts, exams } from '../infrastructure/exam.schema.js';

export interface WorkMark {
  itemId: string;
  kind: 'EXAM' | 'ASSIGNMENT';
  title: string;
  score: number;
  max: number;
  at: Date;
  /** Average of everybody's best in percent, once enough have a mark. */
  classAverage: number | null;
}

export interface WorkLost {
  itemTitle: string;
  question: string;
  topic: string | null;
  lost: number;
  points: number;
}

/**
 * One student's marks in a course and where they lost points (M10.2), for the learning module
 * (section 7.1). The best attempt marked in full counts, as in the marks list; what still waits
 * for the teacher does not. Runs in the caller's transaction, scoped to the workspace.
 */
@Injectable()
export class StudentWork {
  /**
   * Whether the student may see the right answers of an exam or a questions assignment now, by the
   * same rules as on their result page (D87, D90).
   */
  async answersShow(tx: Tx, studentId: string, itemId: string, now = new Date()): Promise<boolean> {
    const [assignment] = await tx
      .select({ dueAt: assignments.dueAt })
      .from(assignments)
      .where(eq(assignments.lessonId, itemId));
    if (assignment) return assignmentRevealed(assignment.dueAt, now);
    const [exam] = await tx
      .select({ reveal: exams.reveal, closesAt: exams.closesAt })
      .from(exams)
      .where(eq(exams.lessonId, itemId));
    if (!exam) return false;
    const [seen] = await tx
      .select({ id: examAttempts.id })
      .from(examAttempts)
      .where(
        and(
          eq(examAttempts.examId, itemId),
          eq(examAttempts.studentUserId, studentId),
          isNotNull(examAttempts.answersSeenAt),
        ),
      )
      .limit(1);
    return isRevealed(exam, now, !!seen);
  }

  /** Whether the student is in the middle of an exam with this teacher; not of an assignment. */
  async inExam(tx: Tx, workspaceId: string, studentId: string, now = new Date()): Promise<boolean> {
    const [open] = await tx
      .select({ id: examAttempts.id })
      .from(examAttempts)
      .innerJoin(lessons, eq(lessons.id, examAttempts.examId))
      .where(
        and(
          eq(examAttempts.workspaceId, workspaceId),
          eq(examAttempts.studentUserId, studentId),
          eq(lessons.kind, 'EXAM'),
          isNull(examAttempts.submittedAt),
          or(isNull(examAttempts.deadlineAt), gt(examAttempts.deadlineAt, now)),
        ),
      )
      .limit(1);
    return !!open;
  }

  /**
   * The wording of every question whose answer this student may not see yet (M10.4b): of exams and
   * questions assignments, also ones not open to them so far, and what upload assignments ask for.
   */
  async hiddenQuestions(
    tx: Tx,
    workspaceId: string,
    studentId: string,
    now = new Date(),
  ): Promise<string[]> {
    const { rows } = await tx.execute<{
      body: string;
      reveal: (typeof exams.$inferSelect)['reveal'] | null;
      closes: string | Date | null;
      due: string | Date | null;
      late: boolean | null;
      assignment: boolean;
      sent: boolean;
      seen: boolean;
    }>(sql`
      select q.body, e.reveal, e.closes_at as closes, s.due_at as due, s.accept_late as late,
        l.kind = 'ASSIGNMENT' as assignment,
        exists (select 1 from exam_attempts a where a.exam_id = x.exam_id
          and a.student_user_id = ${studentId} and a.submitted_at is not null) as sent,
        exists (select 1 from exam_attempts a where a.exam_id = x.exam_id
          and a.student_user_id = ${studentId} and a.answers_seen_at is not null) as seen
      from exam_questions x
      join questions q on q.id = x.question_id
      join exams e on e.lesson_id = x.exam_id
      join lessons l on l.id = x.exam_id
      left join assignments s on s.lesson_id = x.exam_id
      where x.workspace_id = ${workspaceId}
      union all
      select concat_ws(' ', l.title, l.description), null, null, s.due_at, s.accept_late, true,
        false, exists (select 1 from hand_ins h where h.assignment_id = s.lesson_id
          and h.student_user_id = ${studentId} and h.marked_at is not null)
      from assignments s
      join lessons l on l.id = s.lesson_id
      where s.workspace_id = ${workspaceId} and s.type = 'UPLOAD'`);
    const time = (v: string | Date | null) => (v === null ? null : new Date(v));
    const shown = (r: (typeof rows)[number]) => {
      if (!r.assignment)
        return isRevealed({ reveal: r.reveal!, closesAt: time(r.closes) }, now, r.seen);
      const due = time(r.due);
      // Not sent: over only when it can no longer be sent.
      return r.seen || (r.sent ? assignmentRevealed(due, now) : !!due && now >= due && !r.late);
    };
    return rows.filter((r) => !shown(r)).map((r) => r.body);
  }

  /** The latest marks, oldest first. */
  async marks(tx: Tx, studentId: string, courseId: string): Promise<WorkMark[]> {
    const result = await tx.execute<{
      item: string;
      kind: 'EXAM' | 'ASSIGNMENT';
      title: string;
      score: number | string;
      max: number | string;
      at: string | Date;
      average: number | string | null;
    }>(sql`
      with items as (
        select id, kind, title from lessons
        where course_id = ${courseId} and kind in ('EXAM', 'ASSIGNMENT')
      ),
      marked as (
        select a.exam_id as item, a.student_user_id as student, a.score, a.max_score as max,
          a.submitted_at as at
        from exam_attempts a join items i on i.id = a.exam_id
        where a.submitted_at is not null and a.pending_essays = 0 and a.max_score > 0
        union all
        select h.assignment_id, h.student_user_id, h.score, s.max_score, h.submitted_at
        from hand_ins h
        join items i on i.id = h.assignment_id
        join assignments s on s.lesson_id = h.assignment_id
        where h.score is not null
      ),
      best as (
        select distinct on (item, student) * from marked
        order by item, student, score::float / max desc, at desc
      )
      select b.item, i.kind, i.title, b.score, b.max, b.at,
        (select case when count(*) >= ${PERFORMANCE_LIMITS.classOf}
            then avg(o.score::float / o.max) * 100 end
          from best o where o.item = b.item) as average
      from best b join items i on i.id = b.item
      where b.student = ${studentId}
      order by b.at desc, b.item
      limit ${PERFORMANCE_LIMITS.latest}`);
    return result.rows
      .map((r) => ({
        itemId: r.item,
        kind: r.kind,
        title: r.title,
        score: Number(r.score),
        max: Number(r.max),
        at: new Date(r.at),
        classAverage: r.average === null ? null : Math.round(Number(r.average)),
      }))
      .reverse();
  }

  /**
   * Questions of these exams and questions assignments on which the student's best attempt lost
   * points, the most points first.
   */
  async lost(tx: Tx, studentId: string, itemIds: string[]): Promise<WorkLost[]> {
    if (itemIds.length === 0) return [];
    const result = await tx.execute<{
      title: string;
      body: string;
      topic: string | null;
      lost: number | string;
      points: number | string;
    }>(sql`
      with best as (
        select distinct on (a.exam_id) a.id, a.exam_id, a.submitted_at
        from exam_attempts a
        where a.student_user_id = ${studentId} and a.exam_id = any(${`{${itemIds.join(',')}}`}::uuid[])
          and a.submitted_at is not null and a.pending_essays = 0 and a.max_score > 0
        order by a.exam_id, a.score::float / a.max_score desc, a.submitted_at desc
      )
      select l.title, q.body, b.topic, x.points,
        x.points - coalesce(n.earned, 0) as lost
      from best
      join exam_attempts t on t.id = best.id
      join exam_questions x on x.exam_id = best.exam_id and x.question_id = any(t.question_order)
      join questions q on q.id = x.question_id
      join lessons l on l.id = best.exam_id
      left join attempt_answers n on n.attempt_id = best.id and n.question_id = x.question_id
      left join bank_questions b on b.question_id = q.bank_question_id
      where coalesce(n.earned, 0) < x.points
      order by lost desc, best.submitted_at desc, x.position`);
    return result.rows.map((r) => ({
      itemTitle: r.title,
      question: r.body,
      topic: r.topic,
      lost: Number(r.lost),
      points: Number(r.points),
    }));
  }
}
