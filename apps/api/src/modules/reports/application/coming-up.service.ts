import { Injectable } from '@nestjs/common';
import {
  cairoToday,
  COMING_UP_LIMITS,
  type ComingUpItem,
  isLessonReleased,
  liveState,
} from '@edu/shared';
import { shownOnPlatform } from '../../../common/request-context/request-context.js';
import { DatabaseService, setWorkspaceScope } from '../../../database/database.service.js';
import { MarkSignals } from '../../assessment/application/mark-signals.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { OutlineItems } from '../../content/application/outline-items.service.js';
import { StudySignals } from '../../content/application/study-signals.js';
import { GroupClassRepository } from '../../centers/infrastructure/group-class.repository.js';
import { LiveRepository } from '../../live/infrastructure/live.repository.js';
import { currentUserId } from '../../workspaces/application/acting-member.js';
import { itemComing } from '../domain/coming-up.js';

/** Holdings read for the card; a student never holds this many. */
const HOLDINGS_MAX = 500;
const DAY_MS = 86_400_000;

/**
 * The student's "coming up" card (M4.5b-2, D95): exams closing or opening, assignments due,
 * live classes (M7.2), their center groups' online sessions (M7.4) and extra attempts given, in the courses they hold now, and access ending, within
 * COMING_UP_LIMITS.days, across every teacher (on a teacher's own platform, only that
 * teacher's). Soonest first. Each teacher's items are read in that teacher's scope.
 */
@Injectable()
export class ComingUpService {
  constructor(
    private readonly database: DatabaseService,
    private readonly holdings: AccessLookup,
    private readonly items: OutlineItems,
    private readonly study: StudySignals,
    private readonly marks: MarkSignals,
    private readonly live: LiveRepository,
    private readonly groups: GroupClassRepository,
  ) {}

  mine(): Promise<ComingUpItem[]> {
    return this.of(currentUserId());
  }

  /** Any student's card, for their parent (M6.1); the caller checks who asks. */
  async of(userId: string): Promise<ComingUpItem[]> {
    const now = new Date();
    const today = cairoToday(now);
    const lastDay = cairoToday(new Date(now.getTime() + COMING_UP_LIMITS.days * DAY_MS));
    const found = await this.database.transaction(
      async (tx) => {
        const held = (await this.holdings.everythingOf(tx, userId, HOLDINGS_MAX)).filter(
          (h) => h.current && shownOnPlatform(h.workspaceId),
        );
        // Read before any workspace's scope is set: the records are the student's own.
        const records = await this.groups.studentRecords(tx, userId);
        const out: { item: ComingUpItem; key: number }[] = [];
        for (const workspaceId of new Set(held.map((h) => h.workspaceId))) {
          const teacher = await this.items.workspaceById(tx, workspaceId);
          if (!teacher || teacher.status !== 'ACTIVE') continue;
          await setWorkspaceScope(tx, workspaceId);
          const own = held.filter((h) => h.workspaceId === workspaceId);
          const ids = (kind: 'COURSE' | 'BOOK') =>
            own.filter((h) => h.target.kind === kind).map((h) => h.target.id);
          const titles = await this.study.titles(tx, ids('COURSE'), ids('BOOK'));
          const who = { slug: teacher.slug, name: teacher.name };

          for (const i of await this.marks.ofStudent(tx, userId, ids('COURSE'))) {
            const coming = itemComing(i, now, COMING_UP_LIMITS.days);
            if (!coming) continue;
            out.push({
              item: {
                kind: coming.kind,
                teacher: who,
                target: { kind: 'COURSE', id: i.courseId, title: i.courseTitle },
                item: { id: i.id, kind: i.kind, title: i.title },
                at: coming.at?.toISOString() ?? null,
                endsOn: null,
                attempts: coming.attempts,
              },
              // An extra attempt with no closing time goes last.
              key: coming.at?.getTime() ?? Number.MAX_SAFE_INTEGER,
            });
          }
          const until = new Date(now.getTime() + COMING_UP_LIMITS.days * DAY_MS);
          for (const c of await this.live.coming(tx, ids('COURSE'), until)) {
            const state = liveState(c.live, now);
            if (state !== 'LIVE' && state !== 'SCHEDULED') continue;
            // Shown once students can open its page.
            if (!isLessonReleased(c, c, now)) continue;
            out.push({
              item: {
                kind: state === 'LIVE' ? 'LIVE_NOW' : 'LIVE_STARTS',
                teacher: who,
                target: { kind: 'COURSE', id: c.courseId, title: c.courseTitle },
                item: { id: c.live.lessonId, kind: 'LIVE', title: c.title },
                at: c.live.startsAt!.toISOString(),
                endsOn: null,
                attempts: null,
              },
              // One going on now comes before everything.
              key: state === 'LIVE' ? 0 : c.live.startsAt!.getTime(),
            });
          }
          for (const h of own) {
            if (!h.endsOn || h.endsOn < today || h.endsOn > lastDay) continue;
            out.push({
              item: {
                kind: 'ACCESS_ENDS',
                teacher: who,
                target: { ...h.target, title: titles.get(h.target.id) ?? '' },
                item: null,
                at: null,
                endsOn: h.endsOn,
                attempts: null,
              },
              // The end of its last day, near enough for ordering.
              key: Date.parse(`${h.endsOn}T23:59:59+02:00`),
            });
          }
        }

        // The next online session of each group they have a place in, in any center.
        const until = new Date(now.getTime() + COMING_UP_LIMITS.days * DAY_MS);
        for (const record of records) {
          if (!shownOnPlatform(record.workspaceId)) continue;
          const center = await this.items.workspaceById(tx, record.workspaceId);
          if (!center || center.status !== 'ACTIVE') continue;
          await setWorkspaceScope(tx, record.workspaceId);
          for (const s of await this.groups.coming(tx, record.id, now, until)) {
            out.push({
              item: {
                kind: s.live ? 'LIVE_NOW' : 'LIVE_STARTS',
                teacher: { slug: center.slug, name: center.name },
                target: { kind: 'GROUP', id: s.groupId, title: s.groupName },
                item: null,
                at: s.startsAt.toISOString(),
                endsOn: null,
                attempts: null,
              },
              key: s.live ? 0 : s.startsAt.getTime(),
            });
          }
        }
        return out;
      },
      { userId },
    );
    return found
      .sort((a, b) => a.key - b.key)
      .slice(0, COMING_UP_LIMITS.items)
      .map((f) => f.item);
  }
}
