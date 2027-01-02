import { Injectable } from '@nestjs/common';
import { addDays, cairoToday, type ChildWeek } from '@edu/shared';
import { sql } from 'drizzle-orm';
import { DatabaseService, setWorkspaceScope } from '../../../database/database.service.js';
import { type Period, periodBounds } from '../../../database/period.js';
import { MarkSignals } from '../../assessment/application/mark-signals.js';
import { StudentMarks } from '../../assessment/application/student-marks.js';
import { CenterAttendance } from '../../centers/application/center-attendance.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { StudySignals } from '../../content/application/study-signals.js';
import { missedAt } from '../domain/missed.js';

/** Holdings read for the week; a student never holds this many. */
const HOLDINGS_MAX = 500;

/**
 * What one student did in a week (M6.2), read in their own scope: for the parent's page and for
 * the worker's WhatsApp message (M6.3). The caller checks who asks.
 */
@Injectable()
export class WeekSummary {
  constructor(
    private readonly database: DatabaseService,
    private readonly holdings: AccessLookup,
    private readonly items: OutlineItems,
    private readonly study: StudySignals,
    private readonly signals: MarkSignals,
    private readonly studentMarks: StudentMarks,
    private readonly centers: CenterAttendance,
  ) {}

  /** `from`: the week's Saturday. */
  async of(
    studentId: string,
    from: string,
  ): Promise<Pick<ChildWeek, 'teachers' | 'missed' | 'marks' | 'attendance'>> {
    const period: Period = { from, to: addDays(from, 6) };
    const { teachers, missed, attendance } = await this.byTeacher(studentId, period);
    const marks = await this.studentMarks.everywhere(studentId);
    return {
      teachers,
      missed,
      attendance,
      marks: marks
        .filter((m) => {
          const day = cairoToday(new Date(m.lastSubmittedAt));
          return day >= period.from && day <= period.to;
        })
        .map(({ bestAttemptId: _, ...mark }) => mark),
    };
  }

  private byTeacher(
    studentId: string,
    period: Period,
  ): Promise<Pick<ChildWeek, 'teachers' | 'missed' | 'attendance'>> {
    return this.database.transaction(
      async (tx) => {
        const bounds = periodBounds(period);
        const [week] = (
          await tx.execute<{ start: string | Date; end: string | Date }>(
            sql`select ${bounds.start} as start, ${bounds.end} as end`,
          )
        ).rows;
        const [start, end] = [new Date(week.start), new Date(week.end)];
        // Ended access counts too: it may have ended after the week.
        const held = await this.holdings.everythingOf(tx, studentId, HOLDINGS_MAX);
        const teachers: ChildWeek['teachers'] = [];
        const missed: ChildWeek['missed'] = [];
        for (const workspaceId of new Set(held.map((h) => h.workspaceId))) {
          const teacher = await this.items.workspaceById(tx, workspaceId);
          if (!teacher || teacher.status !== 'ACTIVE') continue;
          await setWorkspaceScope(tx, workspaceId);
          const who = { slug: teacher.slug, name: teacher.name };
          const done = await this.study.watchedIn(tx, studentId, period);
          if (done.seconds > 0 || done.finished > 0) {
            teachers.push({
              ...who,
              watchedMinutes: Math.round(done.seconds / 60),
              lessonsFinished: done.finished,
            });
          }
          // Missed work: in courses held now, since the first time they were given.
          const since = new Map<string, Date>();
          for (const g of await this.holdings.studentGrants(tx, studentId)) {
            const at = new Date(g.createdAt);
            const known = since.get(g.target.id);
            if (!known || at < known) since.set(g.target.id, at);
          }
          const courses = held
            .filter((h) => h.current && h.workspaceId === workspaceId && h.target.kind === 'COURSE')
            .map((h) => h.target.id);
          for (const i of await this.signals.ofStudent(tx, studentId, courses)) {
            const at = missedAt(i, since.get(i.courseId) ?? end, start, end);
            if (!at) continue;
            missed.push({
              id: i.id,
              kind: i.kind,
              title: i.title,
              course: { id: i.courseId, title: i.courseTitle },
              teacher: who,
              at: at.toISOString(),
            });
          }
        }
        missed.sort((a, b) => a.at.localeCompare(b.at));
        // Sessions at centers in the week (M5.6c); this moves the scope, so it comes last.
        const attendance = await this.centers.ofStudent(tx, studentId, { start, end });
        return { teachers, missed, attendance };
      },
      { userId: studentId },
    );
  }
}
