import { Injectable, Logger } from '@nestjs/common';
import { WAITLIST_OFFER_HOURS } from '@edu/shared';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { Notifier } from '../../notifications/application/notifier.js';
import type { StudyGroupRow } from '../infrastructure/centers.schema.js';
import { EnrollmentRepository } from '../infrastructure/enrollment.repository.js';
import { GroupRepository } from '../infrastructure/group.repository.js';
import { WaitlistRepository } from '../infrastructure/waitlist.repository.js';

const OFFER_MS = WAITLIST_OFFER_HOURS * 3_600_000;
/** Groups moved along per worker run; the next run takes the rest. */
const SWEEP_BATCH = 200;

/**
 * Offers free places of a group to those waiting (M5.5b, D104), in the API and in the worker. A
 * student with an account hears and answers from their home; for one without, the desk hears and
 * calls them.
 */
@Injectable()
export class WaitlistEngine {
  private readonly logger = new Logger(WaitlistEngine.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: WaitlistRepository,
    private readonly students: EnrollmentRepository,
    private readonly groups: GroupRepository,
    private readonly notifier: Notifier,
  ) {}

  /**
   * Passes on offers that ran out, then offers every free place to the next one waiting, for 24
   * hours. Runs in the center's scope, under its timetable lock. Returns how many were offered.
   */
  async fill(tx: Tx, group: StudyGroupRow): Promise<number> {
    const now = new Date();
    await this.repo.expire(tx, group.id, now);
    if (group.archivedAt) return 0;
    let free = await this.free(tx, group, now);
    let offered = 0;
    while (free > 0) {
      const next = await this.repo.firstWaiting(tx, group.id);
      if (!next) break;
      await this.repo.offer(tx, next.id, now, new Date(now.getTime() + OFFER_MS));
      if (next.userId) {
        await this.notifier.notify(tx, [next.userId], group.workspaceId, {
          kind: 'GROUP_PLACE_OFFERED',
          params: { group: group.name, hours: WAITLIST_OFFER_HOURS },
          link: '/learn',
          dedupeKey: `group-offer:${next.id}`,
        });
      } else {
        await this.notifier.notifyTeam(tx, group.workspaceId, 'centers.student.register', {
          kind: 'WAITLIST_CALL',
          params: { student: next.fullName, group: group.name },
          link: `/w/{slug}/groups/${group.id}`,
          dedupeKey: `waitlist-call:${next.id}`,
        });
      }
      free -= 1;
      offered += 1;
    }
    return offered;
  }

  /** Places neither taken nor held by an offer that has not ended. */
  async free(tx: Tx, group: StudyGroupRow, now = new Date()): Promise<number> {
    const enrolled = (await this.students.activeCounts(tx, [group.id])).get(group.id) ?? 0;
    const held = (await this.repo.heldCounts(tx, [group.id], now)).get(group.id) ?? 0;
    return group.capacity - enrolled - held;
  }

  /** Run by the worker: groups whose offers ran out move along, each in its own center's scope. */
  async sweep(): Promise<number> {
    const due = await this.database.transaction(
      (tx) => this.repo.groupsWithEndedOffers(tx, new Date(), SWEEP_BATCH),
      { platformAdmin: true },
    );
    let offered = 0;
    for (const d of due) {
      try {
        // Not in the platform scope: the team a notice goes to is read in the center's scope.
        offered += await this.database.transaction(
          async (tx) => {
            await this.groups.lockTimetable(tx, d.workspaceId);
            const group = await this.groups.find(tx, d.workspaceId, d.groupId);
            return group ? this.fill(tx, group) : 0;
          },
          { workspaceId: d.workspaceId },
        );
      } catch (error) {
        this.logger.warn(`Waitlist of group ${d.groupId} not moved: ${String(error)}`);
      }
    }
    return offered;
  }
}
