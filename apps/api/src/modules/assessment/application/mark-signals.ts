import { Injectable } from '@nestjs/common';
import { FOLLOWUP_LIMITS, type ReportBucket } from '@edu/shared';
import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { type ActivityPart, activityOf, type Period } from '../../../database/period.js';

/** A student holding a course since a time (from commerce). */
export interface HeldCourse {
  studentUserId: string;
  courseId: string;
  since: Date;
}

/** An exam or assignment in the teacher's report (M4.5a). */
export interface ItemFigures {
  id: string;
  kind: 'EXAM' | 'ASSIGNMENT';
  title: string;
  courseId: string;
  courseTitle: string;
  sat: number;
  average: number | null;
  passed: number | null;
  waiting: number;
  /** An exam that closed in the period: everyone who ever sat it; otherwise null. */
  closedSat: string[] | null;
}

/**
 * An exam or assignment of a course the student holds, with what the student did in it (M4.5b-2):
 * for the student's "coming up" card.
 */
export interface StudentItem {
  id: string;
  kind: 'EXAM' | 'ASSIGNMENT';
  title: string;
  courseId: string;
  courseTitle: string;
  /** When the course and the item are out: both must be past for the student to see it. */
  publishAt: Date | null;
  releaseAt: Date | null;
  opensAt: Date | null;
  closesAt: Date | null;
  maxAttempts: number | null;
  dueAt: Date | null;
  extras: { attempts: number; closesAt: Date | null }[];
  /** Attempts started, whether one was sent, whether the answers were seen. */
  used: number;
  sent: boolean;
  seen: boolean;
  handedIn: boolean;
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

  /**
   * A course's marks sheet (M4.5a): its exams and assignments in the outline's order, and each
   * student's best mark in them (a hand-in once marked).
   */
  async sheet(
    tx: Tx,
    courseId: string,
  ): Promise<{
    items: { id: string; kind: 'EXAM' | 'ASSIGNMENT'; title: string }[];
    marks: Map<string, { score: number; max: number }>;
  }> {
    const items = await tx.execute<{ id: string; kind: 'EXAM' | 'ASSIGNMENT'; title: string }>(sql`
      select l.id, l.kind, l.title from lessons l join course_units u on u.id = l.unit_id
      where l.course_id = ${courseId} and l.kind in ('EXAM', 'ASSIGNMENT')
        and l.visibility <> 'HIDDEN'
      order by u.position, l.position`);
    const marks = new Map<string, { score: number; max: number }>();
    const ids = items.rows.map((r) => r.id);
    if (ids.length) {
      const list = `{${ids.join(',')}}`;
      const best = await tx.execute<{
        item: string;
        student: string;
        score: number | string;
        max: number | string;
      }>(sql`
        select distinct on (a.exam_id, a.student_user_id) a.exam_id as item,
          a.student_user_id as student, a.score, a.max_score as max
        from exam_attempts a
        where a.exam_id = any(${list}::uuid[]) and a.submitted_at is not null and a.max_score > 0
        order by a.exam_id, a.student_user_id, a.score::float / a.max_score desc
      `);
      const files = await tx.execute<{
        item: string;
        student: string;
        score: number | string;
        max: number | string;
      }>(sql`
        select h.assignment_id as item, h.student_user_id as student, h.score, s.max_score as max
        from hand_ins h join assignments s on s.lesson_id = h.assignment_id
        where h.assignment_id = any(${list}::uuid[]) and h.score is not null`);
      for (const r of [...best.rows, ...files.rows]) {
        marks.set(`${r.item}:${r.student}`, { score: Number(r.score), max: Number(r.max) });
      }
    }
    return { items: items.rows, marks };
  }

  /** Each student's average best mark in percent across what they sent here (M4.5a). */
  async averages(tx: Tx, studentIds: string[]): Promise<Map<string, number>> {
    if (studentIds.length === 0) return new Map();
    const list = `{${studentIds.join(',')}}`;
    const result = await tx.execute<{ student: string; average: number | string }>(sql`
      with best as (
        select a.student_user_id as student, a.exam_id,
          max(a.score::float / nullif(a.max_score, 0)) as best
        from exam_attempts a
        where a.student_user_id = any(${list}::uuid[]) and a.submitted_at is not null
        group by 1, 2
        union all
        select h.student_user_id, h.assignment_id, h.score::float / nullif(s.max_score, 0)
        from hand_ins h join assignments s on s.lesson_id = h.assignment_id
        where h.student_user_id = any(${list}::uuid[]) and h.score is not null
      )
      select student, avg(best) * 100 as average from best where best is not null group by 1`);
    return new Map(result.rows.map((r) => [r.student, Math.round(Number(r.average))]));
  }

  /**
   * The exams and assignments of these courses the student could see (published course, item
   * not hidden), with their times and what the student did in them (M4.5b-2). Runs in the
   * teacher's workspace scope.
   */
  async ofStudent(tx: Tx, studentUserId: string, courseIds: string[]): Promise<StudentItem[]> {
    if (courseIds.length === 0) return [];
    const list = `{${courseIds.join(',')}}`;
    const at = (v: string | Date | null) => (v ? new Date(v) : null);
    const result = await tx.execute<{
      id: string;
      kind: 'EXAM' | 'ASSIGNMENT';
      title: string;
      course: string;
      course_title: string;
      publish_at: string | Date | null;
      release_at: string | Date | null;
      opens_at: string | Date | null;
      closes_at: string | Date | null;
      max_attempts: number | null;
      due_at: string | Date | null;
      extras: { attempts: number; closesAt: string | null }[] | null;
      used: number | string;
      sent: boolean;
      seen: boolean;
      handed_in: boolean;
    }>(sql`
      select l.id, l.kind, l.title, l.course_id as course, c.title as course_title,
        c.publish_at, l.release_at, e.opens_at, e.closes_at, e.max_attempts, s.due_at,
        (select json_agg(json_build_object('attempts', x.attempts, 'closesAt', x.closes_at))
          from extra_attempts x
          where x.exam_id = l.id and x.student_user_id = ${studentUserId}) as extras,
        (select count(*) from exam_attempts a
          where a.exam_id = l.id and a.student_user_id = ${studentUserId}) as used,
        exists (select 1 from exam_attempts a
          where a.exam_id = l.id and a.student_user_id = ${studentUserId}
            and a.submitted_at is not null) as sent,
        exists (select 1 from exam_attempts a
          where a.exam_id = l.id and a.student_user_id = ${studentUserId}
            and a.answers_seen_at is not null) as seen,
        exists (select 1 from hand_ins h
          where h.assignment_id = l.id and h.student_user_id = ${studentUserId}) as handed_in
      from lessons l
      join courses c on c.id = l.course_id and c.status = 'PUBLISHED' and c.deleted_at is null
      left join exams e on e.lesson_id = l.id
      left join assignments s on s.lesson_id = l.id
      where l.course_id = any(${list}::uuid[]) and l.kind in ('EXAM', 'ASSIGNMENT')
        and l.visibility <> 'HIDDEN'
        and (
          (l.kind = 'EXAM' and exists (select 1 from exam_questions q where q.exam_id = l.id))
          or (l.kind = 'ASSIGNMENT' and s.due_at is not null)
        )`);
    return result.rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      courseId: r.course,
      courseTitle: r.course_title,
      publishAt: at(r.publish_at),
      releaseAt: at(r.release_at),
      opensAt: at(r.opens_at),
      closesAt: at(r.closes_at),
      maxAttempts: r.max_attempts,
      dueAt: at(r.due_at),
      extras: (r.extras ?? []).map((x) => ({ attempts: x.attempts, closesAt: at(x.closesAt) })),
      used: Number(r.used),
      sent: r.sent,
      seen: r.seen,
      handedIn: r.handed_in,
    }));
  }

  /** Exam attempts sent, per day or month and in all, and who sent where (M4.5c-1). */
  platformExams(tx: Tx, p: Period, bucket: ReportBucket): Promise<ActivityPart> {
    return activityOf(
      tx,
      sql`select workspace_id, student_user_id as student, submitted_at as at
        from exam_attempts where submitted_at is not null`,
      p,
      bucket,
      false,
    );
  }

  /** Hand-ins sent (their last send), per day or month and in all, and where (M4.5c-1). */
  platformHandIns(tx: Tx, p: Period, bucket: ReportBucket): Promise<ActivityPart> {
    return activityOf(
      tx,
      sql`select workspace_id, student_user_id as student, submitted_at as at from hand_ins`,
      p,
      bucket,
      false,
    );
  }

  /**
   * Marking waiting for the team (M4.5b-1): written answers of sent attempts, and hand-ins, with
   * when the oldest of each was sent.
   */
  async waitingWork(tx: Tx): Promise<{
    answers: { count: number; since: Date | null };
    handIns: { count: number; since: Date | null };
  }> {
    const result = await tx.execute<{
      answers: number | string;
      answers_since: string | Date | null;
      hand_ins: number | string;
      hand_ins_since: string | Date | null;
    }>(sql`
      select
        (select count(*) from attempt_answers w
          join exam_attempts a on a.id = w.attempt_id and a.submitted_at is not null
          join questions q on q.id = w.question_id and q.kind = 'ESSAY'
          join exam_questions eq on eq.exam_id = a.exam_id and eq.question_id = w.question_id
          where w.earned is null) as answers,
        (select min(a.submitted_at) from attempt_answers w
          join exam_attempts a on a.id = w.attempt_id and a.submitted_at is not null
          join questions q on q.id = w.question_id and q.kind = 'ESSAY'
          join exam_questions eq on eq.exam_id = a.exam_id and eq.question_id = w.question_id
          where w.earned is null) as answers_since,
        (select count(*) from hand_ins where marked_at is null) as hand_ins,
        (select min(submitted_at) from hand_ins where marked_at is null) as hand_ins_since`);
    const r = result.rows[0];
    const at = (v: string | Date | null | undefined) => (v ? new Date(v) : null);
    return {
      answers: { count: Number(r?.answers ?? 0), since: at(r?.answers_since) },
      handIns: { count: Number(r?.hand_ins ?? 0), since: at(r?.hand_ins_since) },
    };
  }

  /**
   * Exams closing and assignments due between now and `days` ahead (M4.5b-1), soonest first, in
   * published courses and visible to students, with the students who already sent each.
   */
  async deadlines(
    tx: Tx,
    days: number,
    limit: number,
  ): Promise<
    {
      id: string;
      kind: 'EXAM' | 'ASSIGNMENT';
      title: string;
      courseId: string;
      courseTitle: string;
      at: Date;
      sentBy: string[];
    }[]
  > {
    const result = await tx.execute<{
      id: string;
      kind: 'EXAM' | 'ASSIGNMENT';
      title: string;
      course: string;
      course_title: string;
      at: string | Date;
      sent_by: string[] | null;
    }>(sql`
      with due as (
        select e.lesson_id as id, e.closes_at as at from exams e
        where e.closes_at > now() and e.closes_at <= now() + make_interval(days => ${days})
          and exists (select 1 from exam_questions q where q.exam_id = e.lesson_id)
        union all
        select s.lesson_id, s.due_at from assignments s
        where s.due_at > now() and s.due_at <= now() + make_interval(days => ${days})
      )
      select l.id, l.kind, l.title, l.course_id as course, c.title as course_title, due.at,
        case when l.kind = 'EXAM' then
          (select array_agg(distinct a.student_user_id) from exam_attempts a
            where a.exam_id = l.id and a.submitted_at is not null)
        else
          (select array_agg(h.student_user_id) from hand_ins h where h.assignment_id = l.id)
        end as sent_by
      from due
      join lessons l on l.id = due.id and l.visibility <> 'HIDDEN'
      join courses c on c.id = l.course_id and c.status = 'PUBLISHED'
      order by due.at, l.title
      limit ${limit}`);
    return result.rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      courseId: r.course,
      courseTitle: r.course_title,
      at: new Date(r.at),
      sentBy: r.sent_by ?? [],
    }));
  }

  /**
   * For the teacher's reports (M4.5a, D95): each exam or assignment sent in the period (between
   * `start` and `end`) with how many sent it, the average of their best marks, who passed and
   * what waits to be marked; and exams that closed in the period with everyone who ever sat them,
   * so the caller counts holders who missed them.
   */
  async report(tx: Tx, start: SQL, end: SQL, courseId?: string): Promise<ItemFigures[]> {
    const course = courseId ? sql`and l.course_id = ${courseId}` : sql``;
    const sent = await tx.execute<{
      id: string;
      kind: 'EXAM' | 'ASSIGNMENT';
      title: string;
      course: string;
      course_title: string;
      pass_percent: number | null;
      sat: number | string;
      average: number | string | null;
      passed: number | string;
      waiting: number | string;
      closed: boolean;
    }>(sql`
      with best as (
        select a.exam_id, a.student_user_id,
          max(a.score::float / nullif(a.max_score, 0)) as best,
          bool_or(a.pending_essays > 0) as waiting
        from exam_attempts a
        where a.submitted_at >= ${start} and a.submitted_at < ${end}
        group by a.exam_id, a.student_user_id
      ),
      files as (
        select h.assignment_id as exam_id, h.student_user_id,
          h.score::float / nullif(s.max_score, 0) as best, h.marked_at is null as waiting
        from hand_ins h join assignments s on s.lesson_id = h.assignment_id
        where h.submitted_at >= ${start} and h.submitted_at < ${end}
      ),
      sent as (select * from best union all select * from files)
      select l.id, l.kind, l.title, l.course_id as course, c.title as course_title,
        case when l.kind = 'EXAM' then e.pass_percent end as pass_percent,
        count(sent.student_user_id) as sat,
        avg(sent.best) * 100 as average,
        count(*) filter (
          where l.kind = 'EXAM' and e.pass_percent is not null
            and sent.best * 100 >= e.pass_percent) as passed,
        count(*) filter (where sent.waiting) as waiting,
        coalesce(l.kind = 'EXAM' and e.closes_at >= ${start} and e.closes_at < ${end}
          and e.closes_at <= now(), false) as closed
      from lessons l
      join courses c on c.id = l.course_id
      left join exams e on e.lesson_id = l.id
      left join sent on sent.exam_id = l.id
      where l.kind in ('EXAM', 'ASSIGNMENT') and l.visibility <> 'HIDDEN' ${course}
      group by l.id, l.kind, l.title, l.course_id, c.title, e.pass_percent, e.closes_at
      having count(sent.student_user_id) > 0
        or (l.kind = 'EXAM' and e.closes_at >= ${start} and e.closes_at < ${end}
          and e.closes_at <= now())
      order by c.title, l.title`);
    const closed = sent.rows.filter((r) => r.closed).map((r) => r.id);
    const ever = new Map<string, string[]>();
    if (closed.length) {
      const sat = await tx.execute<{ exam: string; students: string[] }>(sql`
        select exam_id as exam, array_agg(distinct student_user_id) as students
        from exam_attempts where exam_id = any(${`{${closed.join(',')}}`}::uuid[])
        group by exam_id`);
      for (const r of sat.rows) ever.set(r.exam, r.students);
    }
    return sent.rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      courseId: r.course,
      courseTitle: r.course_title,
      sat: Number(r.sat),
      average: r.average === null ? null : Math.round(Number(r.average)),
      passed: r.pass_percent === null ? null : Number(r.passed),
      waiting: Number(r.waiting),
      closedSat: r.closed ? (ever.get(r.id) ?? []) : null,
    }));
  }
}

function heldRows(held: HeldCourse[]) {
  const students = `{${held.map((h) => h.studentUserId).join(',')}}`;
  const courses = `{${held.map((h) => h.courseId).join(',')}}`;
  const since = `{${held.map((h) => `"${h.since.toISOString()}"`).join(',')}}`;
  return sql`select * from unnest(${students}::uuid[], ${courses}::uuid[], ${since}::timestamptz[])`;
}
