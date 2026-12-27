import { Injectable } from '@nestjs/common';
import { FOLLOWUP_LIMITS } from '@edu/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';

/** A student holding a course since a time (from commerce). */
export interface HeldCourse {
  studentUserId: string;
  courseId: string;
  since: Date;
}

export interface MarkSignal {
  studentUserId: string;
  courseId: string;
  /** The exam or assignment item. */
  itemId: string;
  title: string;
  /** LOW_SCORE only: the best mark in whole percent. */
  percent?: number;
  /** LOW_SCORE only: an exam (not an assignment), so it can be given an extra attempt. */
  exam?: boolean;
}

/**
 * What the follow-up rules ask about exams and assignments (M4.4a), for the other modules
 * (section 7.1). Looks back FOLLOWUP_LIMITS.lookBackDays. Runs in the caller's transaction,
 * scoped to the workspace.
 */
@Injectable()
export class MarkSignals {
  /**
   * Exams with questions that closed in the last days while the student held their course and
   * could see them, which the student never started.
   */
  async missed(tx: Tx, held: HeldCourse[]): Promise<MarkSignal[]> {
    if (held.length === 0) return [];
    const result = await tx.execute<{
      student: string;
      course: string;
      item: string;
      title: string;
    }>(sql`
      with held(student, course, since) as (${heldRows(held)})
      select held.student, held.course, l.id as item, l.title
      from exams e
      join lessons l on l.id = e.lesson_id and l.kind = 'EXAM' and l.visibility <> 'HIDDEN'
      join courses c on c.id = l.course_id and c.status = 'PUBLISHED'
      join held on held.course = l.course_id and held.since <= e.closes_at
      where e.closes_at <= now()
        and e.closes_at > now() - make_interval(days => ${FOLLOWUP_LIMITS.lookBackDays})
        and greatest(c.publish_at, coalesce(l.release_at, c.publish_at)) < e.closes_at
        and exists (select 1 from exam_questions q where q.exam_id = e.lesson_id)
        and not exists (
          select 1 from exam_attempts a
          where a.exam_id = e.lesson_id and a.student_user_id = held.student
        )`);
    return result.rows.map((r) => ({
      studentUserId: r.student,
      courseId: r.course,
      itemId: r.item,
      title: r.title,
    }));
  }

  /**
   * Exams and assignments marked in full in the last days whose best mark is under `percent`.
   * Answers still waiting for the teacher are not counted yet.
   */
  async low(tx: Tx, held: HeldCourse[], percent: number): Promise<MarkSignal[]> {
    if (held.length === 0) return [];
    const back = FOLLOWUP_LIMITS.lookBackDays;
    const result = await tx.execute<{
      student: string;
      course: string;
      item: string;
      title: string;
      percent: number | string;
      kind: string;
    }>(sql`
      with held(student, course, since) as (${heldRows(held)}),
      marks as (
        select a.student_user_id as student, a.exam_id as item,
          max(floor(a.score * 100.0 / a.max_score)) as percent,
          max(a.submitted_at) as at
        from exam_attempts a
        where a.submitted_at is not null and a.pending_essays = 0 and a.max_score > 0
        group by a.student_user_id, a.exam_id
        union all
        select h.student_user_id, h.assignment_id,
          floor(h.score * 100.0 / s.max_score), h.marked_at
        from hand_ins h
        join assignments s on s.lesson_id = h.assignment_id
        where h.marked_at is not null
      )
      select held.student, held.course, l.id as item, l.title, m.percent, l.kind
      from marks m
      join lessons l on l.id = m.item
      join held on held.course = l.course_id and held.student = m.student
      where m.percent < ${percent}
        and m.at > now() - make_interval(days => ${back})`);
    return result.rows.map((r) => ({
      studentUserId: r.student,
      courseId: r.course,
      itemId: r.item,
      title: r.title,
      percent: Number(r.percent),
      exam: r.kind === 'EXAM',
    }));
  }
}

function heldRows(held: HeldCourse[]) {
  const students = `{${held.map((h) => h.studentUserId).join(',')}}`;
  const courses = `{${held.map((h) => h.courseId).join(',')}}`;
  const since = `{${held.map((h) => `"${h.since.toISOString()}"`).join(',')}}`;
  return sql`select * from unnest(${students}::uuid[], ${courses}::uuid[], ${since}::timestamptz[])`;
}
