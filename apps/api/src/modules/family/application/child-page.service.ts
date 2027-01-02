import { Injectable } from '@nestjs/common';
import type { ChildHolding, ChildPage } from '@edu/shared';
import { DatabaseService, setWorkspaceScope } from '../../../database/database.service.js';
import { StudentMarks } from '../../assessment/application/student-marks.js';
import { CenterAttendance } from '../../centers/application/center-attendance.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { StudySignals } from '../../content/application/study-signals.js';
import { ComingUpService } from '../../reports/application/coming-up.service.js';
import { FamilyService } from './family.service.js';

/** Holdings read for the page; a student never holds this many. */
const HOLDINGS_MAX = 500;

/**
 * One child as their parent sees them (M6.1, D107): what they hold now and how far they got,
 * what is coming up, and their marks, across teachers. Read only. The link is checked first; the
 * rest is read in the child's own scope, so it is exactly what the child sees and no more.
 */
@Injectable()
export class ChildPageService {
  constructor(
    private readonly database: DatabaseService,
    private readonly family: FamilyService,
    private readonly holdings: AccessLookup,
    private readonly items: OutlineItems,
    private readonly study: StudySignals,
    private readonly marks: StudentMarks,
    private readonly comingUp: ComingUpService,
    private readonly centers: CenterAttendance,
  ) {}

  async page(studentId: string): Promise<ChildPage> {
    const child = await this.family.child(studentId);
    const teachers = await this.teachers(child.id);
    const comingUp = await this.comingUp.of(child.id);
    const marks = await this.marks.everywhere(child.id);
    const attendance = await this.database.transaction(
      (tx) => this.centers.ofStudent(tx, child.id),
      { userId: child.id },
    );
    return {
      attendance,
      child,
      teachers,
      comingUp,
      // A parent does not open attempts.
      marks: marks.map(({ bestAttemptId: _, ...mark }) => mark),
    };
  }

  private teachers(studentId: string): Promise<ChildPage['teachers']> {
    return this.database.transaction(
      async (tx) => {
        const held = (await this.holdings.everythingOf(tx, studentId, HOLDINGS_MAX)).filter(
          (h) => h.current,
        );
        const out: ChildPage['teachers'] = [];
        for (const workspaceId of new Set(held.map((h) => h.workspaceId))) {
          const teacher = await this.items.workspaceById(tx, workspaceId);
          if (!teacher || teacher.status !== 'ACTIVE') continue;
          await setWorkspaceScope(tx, workspaceId);
          const own = held.filter((h) => h.workspaceId === workspaceId);
          const ids = (kind: 'COURSE' | 'BOOK') =>
            own.filter((h) => h.target.kind === kind).map((h) => h.target.id);
          const titles = await this.study.titles(tx, ids('COURSE'), ids('BOOK'));
          const progress = await this.study.progress(tx, studentId, ids('COURSE'));
          out.push({
            slug: teacher.slug,
            name: teacher.name,
            holdings: own.map((h): ChildHolding => {
              const course = h.target.kind === 'COURSE';
              const p = progress.get(h.target.id);
              return {
                kind: h.target.kind,
                id: h.target.id,
                title: titles.get(h.target.id) ?? '',
                endsOn: h.endsOn,
                lessons: course ? (p?.lessons ?? 0) : null,
                finished: course ? (p?.finished ?? 0) : null,
                lastWatchedAt: p?.lastAt?.toISOString() ?? null,
              };
            }),
          });
        }
        return out;
      },
      { userId: studentId },
    );
  }
}
