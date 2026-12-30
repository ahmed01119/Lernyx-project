import { HttpStatus, Injectable } from '@nestjs/common';
import { addDays, cairoToday, type ChildWeek, isSummaryWeek } from '@edu/shared';
import { sql } from 'drizzle-orm';
import { AppError } from '../../../common/errors/app-error.js';
import { DatabaseService, setWorkspaceScope } from '../../../database/database.service.js';
import { type Period, periodBounds } from '../../../database/period.js';
import { MarkSignals } from '../../assessment/application/mark-signals.js';
import { ResultsService } from '../../assessment/application/results.service.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { StudySignals } from '../../content/application/study-signals.js';
import { missedAt } from '../domain/missed.js';
import { FamilyService } from './family.service.js';

/** Holdings read for the week; a student never holds this many. */
const HOLDINGS_MAX = 500;

/**
 * A child's week for their parent (M6.2, D107), worked out when it is opened, so a mark given
 * later shows too. Read in the child's own scope, like the child's page.
 */
@Injectable()
export class ChildWeekService {
  constructor(
    private readonly database: DatabaseService,
    private readonly family: FamilyService,
    private readonly holdings: AccessLookup,
    private readonly items: OutlineItems,
    private readonly study: StudySignals,
    private readonly signals: MarkSignals,
    private readonly results: ResultsService,
  ) {}

  async week(studentId: string, from: string): Promise<ChildWeek> {
    const child = await this.family.child(studentId);
    const today = cairoToday();
    if (!isSummaryWeek(from, today)) throw new AppError('NOT_FOUND', HttpStatus.NOT_FOUND);
    const period: Period = { from, to: addDays(from, 6) };
    const beside = (days: number) => {
      const start = addDays(from, days);
      return isSummaryWeek(start, today) ? start : null;
    };
    const { teachers, missed } = await this.byTeacher(child.id, period);
    const marks = await this.results.ofStudentEverywhere(child.id);
    return {
      child,
      ...period,
      previous: beside(-7),
      next: beside(7),
      teachers,
      marks: marks
        .filter((m) => {
          const day = cairoToday(new Date(m.lastSubmittedAt));
          return day >= period.from && day <= period.to;
        })
        .map(({ bestAttemptId: _, ...mark }) => mark),
      missed,
    };
  }

  private byTeacher(
    studentId: string,
    period: Period,
  ): Promise<Pick<ChildWeek, 'teachers' | 'missed'>> {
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
        return { teachers, missed };
      },
      { userId: studentId },
    );
  }
}
