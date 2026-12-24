import { Inject, Injectable } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service.js';
import { AccessLookup } from '../../commerce/application/access-lookup.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { ReleaseRepository } from '../infrastructure/release.repository.js';
import { EXAM_ITEMS, type ExamItems } from './exam-items.port.js';

/** Items looked at per run; more wait for the next one. */
const PER_RUN = 1000;

/**
 * Run by the worker every minute (M4.2): when lessons, exams or assignments become visible (the
 * course published, a scheduled time reached, or shown again), the students holding the course
 * hear about it once, folded per course while unread. An exam or a questions assignment with no
 * questions yet waits until it has some, as students do not see it before.
 */
@Injectable()
export class ReleaseWatch {
  constructor(
    private readonly database: DatabaseService,
    private readonly releases: ReleaseRepository,
    private readonly access: AccessLookup,
    private readonly notifier: Notifier,
    @Inject(EXAM_ITEMS) private readonly exams: ExamItems,
  ) {}

  async run(): Promise<number> {
    return this.database.transaction(
      async (tx) => {
        const found = await this.releases.unannounced(tx, PER_RUN);
        const empty = await this.exams.empty(
          tx,
          found.filter((f) => f.kind !== 'LESSON').map((f) => f.id),
        );
        const ready = found.filter((f) => !empty.has(f.id));
        const byCourse = new Map<string, typeof ready>();
        for (const f of ready) byCourse.set(f.courseId, [...(byCourse.get(f.courseId) ?? []), f]);
        const holders = await this.access.courseHolders(tx, [...byCourse.keys()]);
        for (const [courseId, items] of byCourse) {
          const first = items[0];
          await this.notifier.notify(tx, holders.get(courseId) ?? [], first.workspaceId, {
            kind: 'CONTENT_RELEASED',
            params: { course: first.courseTitle, title: items.at(-1)!.title },
            link: `/t/{slug}/c/${courseId}`,
            groupKey: `released:${courseId}`,
            count: items.length,
          });
        }
        await this.releases.markAnnounced(
          tx,
          ready.map((f) => f.id),
        );
        return ready.length;
      },
      { platformAdmin: true },
    );
  }
}
