import { Injectable } from '@nestjs/common';
import { FOLLOWUP_LIMITS, type ReportBucket } from '@edu/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import {
  type ActivityPart,
  activityOf,
  type Period,
  periodBounds,
} from '../../../database/period.js';

/** A student holding a course since a time (from commerce). */
export interface HeldCourse {
  studentUserId: string;
  courseId: string;
  since: Date;
}

export interface StudyState extends HeldCourse {
  /** The last time they watched or finished a lesson of the course; null if never. */
  lastAt: Date | null;
  /** Lessons out now that they have not finished. */
  remaining: number;
  /** Of those, the ones they could watch for the grace days (FOLLOWUP_LIMITS.behindGraceDays). */
  behind: number;
}

/**
 * What the follow-up rules ask about watching (M4.4a), for the other modules (section 7.1).
 * Counts lessons students can see now that have a ready video or file; exams and assignments
 * are left to the assessment module. Runs in the caller's transaction, scoped to the workspace.
 */
@Injectable()
export class StudySignals {
  async states(tx: Tx, held: HeldCourse[]): Promise<StudyState[]> {
    if (held.length === 0) return [];
    const students = `{${held.map((h) => h.studentUserId).join(',')}}`;
    const courses = `{${held.map((h) => h.courseId).join(',')}}`;
    const since = `{${held.map((h) => `"${h.since.toISOString()}"`).join(',')}}`;
    const grace = FOLLOWUP_LIMITS.behindGraceDays;
    const result = await tx.execute<{
      student: string;
      course: string;
      last_at: Date | string | null;
      remaining: number | string;
      behind: number | string;
    }>(sql`
      with held(student, course, since) as (
        select * from unnest(${students}::uuid[], ${courses}::uuid[], ${since}::timestamptz[])
      ),
      items as (
        select l.id, l.course_id,
          greatest(c.publish_at, coalesce(l.release_at, c.publish_at)) as out_at
        from lessons l
        join courses c on c.id = l.course_id
        where l.course_id = any(${courses}::uuid[])
          and l.kind = 'LESSON'
          and l.visibility <> 'HIDDEN'
          and c.status = 'PUBLISHED'
          and exists (
            select 1 from lesson_media lm
            join media_assets m on m.id = lm.media_asset_id
            where lm.lesson_id = l.id and m.status = 'READY'
          )
      )
      select held.student, held.course,
        (select max(lp.updated_at) from lesson_progress lp
          where lp.user_id = held.student and lp.course_id = held.course) as last_at,
        count(i.id) filter (where i.out_at <= now() and lp.completed_at is null) as remaining,
        count(i.id) filter (
          where greatest(i.out_at, held.since) <= now() - make_interval(days => ${grace})
            and lp.completed_at is null
        ) as behind
      from held
      left join items i on i.course_id = held.course
      left join lesson_progress lp on lp.lesson_id = i.id and lp.user_id = held.student
      group by held.student, held.course`);
    const found = new Map(result.rows.map((r) => [`${r.student}:${r.course}`, r]));
    return held.map((h) => {
      const r = found.get(`${h.studentUserId}:${h.courseId}`);
      return {
        ...h,
        lastAt: r?.last_at ? new Date(r.last_at) : null,
        remaining: Number(r?.remaining ?? 0),
        behind: Number(r?.behind ?? 0),
      };
    });
  }

  /**
   * How far a student got in these courses (M4.4b): lessons out now with a ready video or file,
   * those finished, and the last watch.
   */
  async progress(
    tx: Tx,
    studentId: string,
    courseIds: string[],
  ): Promise<Map<string, { lessons: number; finished: number; lastAt: Date | null }>> {
    if (courseIds.length === 0) return new Map();
    const result = await tx.execute<{
      course: string;
      lessons: number | string;
      finished: number | string;
      last_at: Date | string | null;
    }>(sql`
      select c.id as course,
        count(l.id) as lessons,
        count(lp.completed_at) as finished,
        (select max(p.updated_at) from lesson_progress p
          where p.user_id = ${studentId} and p.course_id = c.id) as last_at
      from courses c
      left join lessons l on l.course_id = c.id and l.kind = 'LESSON'
        and l.visibility <> 'HIDDEN'
        and greatest(c.publish_at, coalesce(l.release_at, c.publish_at)) <= now()
        and exists (
          select 1 from lesson_media lm join media_assets m on m.id = lm.media_asset_id
          where lm.lesson_id = l.id and m.status = 'READY'
        )
      left join lesson_progress lp on lp.lesson_id = l.id and lp.user_id = ${studentId}
      where c.id = any(${`{${courseIds.join(',')}}`}::uuid[])
      group by c.id`);
    return new Map(
      result.rows.map((r) => [
        r.course,
        {
          lessons: Number(r.lessons),
          finished: Number(r.finished),
          lastAt: r.last_at ? new Date(r.last_at) : null,
        },
      ]),
    );
  }

  /**
   * For the teacher's reports (M4.5a): per course, lessons out now with a ready video or file,
   * the lessons each student finished among them, and who watched since a time.
   */
  async courseWatching(
    tx: Tx,
    courseIds: string[],
    since: Date,
  ): Promise<{
    lessons: Map<string, number>;
    finished: Map<string, Map<string, number>>;
    watched: Map<string, Set<string>>;
  }> {
    const lessons = new Map<string, number>();
    const finished = new Map<string, Map<string, number>>();
    const watched = new Map<string, Set<string>>();
    if (courseIds.length === 0) return { lessons, finished, watched };
    const ids = `{${courseIds.join(',')}}`;
    const out = sql`
      select l.id, l.course_id from lessons l join courses c on c.id = l.course_id
      where l.course_id = any(${ids}::uuid[]) and l.kind = 'LESSON' and l.visibility <> 'HIDDEN'
        and c.publish_at is not null
        and greatest(c.publish_at, coalesce(l.release_at, c.publish_at)) <= now()
        and exists (
          select 1 from lesson_media lm join media_assets m on m.id = lm.media_asset_id
          where lm.lesson_id = l.id and m.status = 'READY'
        )`;
    const counts = await tx.execute<{ course: string; n: number | string }>(sql`
      with out as (${out}) select course_id as course, count(*) as n from out group by course_id`);
    for (const r of counts.rows) lessons.set(r.course, Number(r.n));
    const done = await tx.execute<{ course: string; student: string; n: number | string }>(sql`
      with out as (${out})
      select out.course_id as course, p.user_id as student, count(*) as n
      from lesson_progress p join out on out.id = p.lesson_id
      where p.completed_at is not null
      group by out.course_id, p.user_id`);
    for (const r of done.rows) {
      const m = finished.get(r.course) ?? new Map<string, number>();
      m.set(r.student, Number(r.n));
      finished.set(r.course, m);
    }
    const seen = await tx.execute<{ course: string; student: string }>(sql`
      select distinct course_id as course, user_id as student from lesson_progress
      where course_id = any(${ids}::uuid[]) and updated_at >= ${since.toISOString()}::timestamptz`);
    for (const r of seen.rows) {
      const set = watched.get(r.course) ?? new Set<string>();
      set.add(r.student);
      watched.set(r.course, set);
    }
    return { lessons, finished, watched };
  }

  /** The workspace's courses not deleted, by title, for the reports' filter (M4.5a). */
  async courseList(tx: Tx): Promise<{ id: string; title: string }[]> {
    const result = await tx.execute<{ id: string; title: string }>(sql`
      select id, title from courses where deleted_at is null order by title`);
    return result.rows;
  }

  /** Students who watched, per day or month and in all, and where (M4.5c-1, Super Admin). */
  platformWatching(tx: Tx, p: Period, bucket: ReportBucket): Promise<ActivityPart> {
    return activityOf(
      tx,
      sql`select workspace_id, user_id as student, started_at as at
        from watch_sessions where not is_staff`,
      p,
      bucket,
      true,
    );
  }

  /** Bytes held by each workspace's files, uploads in progress included (M4.5c-1). */
  async storageByWorkspace(tx: Tx): Promise<Map<string, number>> {
    const result = await tx.execute<{ workspace_id: string; bytes: number | string }>(sql`
      select workspace_id, sum(size_bytes) as bytes from media_assets
      where deleted_at is null group by workspace_id`);
    return new Map(result.rows.map((r) => [r.workspace_id, Number(r.bytes)]));
  }

  /** Titles of these courses and books (M4.5b-2), deleted ones too: a student may still hold them. */
  async titles(tx: Tx, courseIds: string[], bookIds: string[]): Promise<Map<string, string>> {
    if (courseIds.length + bookIds.length === 0) return new Map();
    const result = await tx.execute<{ id: string; title: string }>(sql`
      select id, title from courses where id = any(${`{${courseIds.join(',')}}`}::uuid[])
      union all
      select id, title from books where id = any(${`{${bookIds.join(',')}}`}::uuid[])`);
    return new Map(result.rows.map((r) => [r.id, r.title]));
  }

  /** The last time each student watched a lesson of the scoped workspace. */
  async lastWatched(tx: Tx, studentIds: string[]): Promise<Map<string, Date>> {
    if (studentIds.length === 0) return new Map();
    const result = await tx.execute<{ student: string; at: Date | string }>(sql`
      select user_id as student, max(updated_at) as at from lesson_progress
      where user_id = any(${`{${studentIds.join(',')}}`}::uuid[])
      group by user_id`);
    return new Map(result.rows.map((r) => [r.student, new Date(r.at)]));
  }

  /**
   * What one student did in the scoped workspace over a period (M6.2): seconds of video played,
   * by when it was started, and lessons finished.
   */
  async watchedIn(
    tx: Tx,
    studentId: string,
    p: Period,
  ): Promise<{ seconds: number; finished: number }> {
    const { start, end } = periodBounds(p);
    const result = await tx.execute<{ seconds: number | string; finished: number | string }>(sql`
      select
        (select coalesce(sum(w.watched_seconds), 0) from watch_sessions w
          where w.user_id = ${studentId} and w.workspace_id = app_current_workspace_id()
            and not w.is_staff and w.started_at >= ${start} and w.started_at < ${end}) as seconds,
        (select count(*) from lesson_progress p
          where p.user_id = ${studentId} and p.workspace_id = app_current_workspace_id()
            and p.completed_at >= ${start} and p.completed_at < ${end}) as finished`);
    const [row] = result.rows;
    return { seconds: Number(row.seconds), finished: Number(row.finished) };
  }
}
