import { Injectable, Logger } from '@nestjs/common';
import { cairoToday } from '@edu/shared';
import { DatabaseService, type Tx } from '../../../database/database.service.js';
import { FamilyLookup } from '../../family/application/family-lookup.js';
import { Notifier } from '../../notifications/application/notifier.js';
import { arrivalStatus } from '../domain/attendance.js';
import {
  AttendanceRepository,
  type ExpectedStudent,
  type NewMark,
} from '../infrastructure/attendance.repository.js';
import {
  GroupClassRepository,
  type SessionOfGroup,
} from '../infrastructure/group-class.repository.js';

/** Sessions closed per run; the next run takes the rest. */
const PER_RUN = 500;

/**
 * Run by the worker (M5.6a, D127): an hour after a session ends its attendance closes. A session
 * given online (M7.4) turns its visits into marks, late after the first 15 minutes. Then, if any
 * student was marked at all, those still not marked are absent; a session whose attendance was
 * never taken stays so, and nobody is marked absent for it. A person's mark is never replaced.
 * Each student absent then, and their parents, are told in the app and on the phone (M5.6c);
 * a mark changed later tells nobody.
 */
@Injectable()
export class AttendanceCloser {
  private readonly logger = new Logger(AttendanceCloser.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: AttendanceRepository,
    private readonly sessions: GroupClassRepository,
    private readonly family: FamilyLookup,
    private readonly notifier: Notifier,
  ) {}

  /** Sessions closed. */
  async run(now = new Date()): Promise<number> {
    const due = await this.database.transaction((tx) => this.repo.toClose(tx, now, PER_RUN), {
      platformAdmin: true,
    });
    let closed = 0;
    for (const { id, workspaceId } of due) {
      try {
        if (await this.close(id, workspaceId, now)) closed += 1;
      } catch (error) {
        this.logger.error(`Closing the attendance of session ${id} failed`, error as Error);
      }
    }
    return closed;
  }

  private async close(id: string, workspaceId: string, now: Date): Promise<boolean> {
    // Parents' links are seen by their two people and the platform only: read them first.
    const parents = await this.database.transaction(
      async (tx) => {
        const found = await this.sessions.find(tx, id);
        if (!found) return new Map<string, string[]>();
        const expected = await this.repo.expected(tx, found.session);
        return this.family.parentsOf(
          tx,
          expected.flatMap((s) => (s.userId ? [s.userId] : [])),
        );
      },
      { platformAdmin: true },
    );
    return this.database.transaction(
      async (tx) => {
        const found = await this.sessions.find(tx, id, true);
        if (!found || found.session.attendanceClosedAt) return false;
        const { session } = found;
        const expected = await this.repo.expected(tx, session);
        const base = { sessionId: id, workspaceId, markedByUserId: null };
        if (session.liveStartedAt) {
          const visits = new Map(
            (await this.sessions.attendance(tx, id)).map((v) => [v.userId, v.firstJoinedAt]),
          );
          const online: NewMark[] = [];
          for (const s of expected) {
            const joinedAt = s.userId ? visits.get(s.userId) : undefined;
            if (!joinedAt) continue;
            online.push({
              ...base,
              studentId: s.id,
              status: arrivalStatus(session, joinedAt),
              method: 'ONLINE',
              checkedInAt: joinedAt,
            });
          }
          await this.repo.addMissing(tx, online);
        }
        const marked = new Set((await this.repo.records(tx, id)).map((r) => r.studentId));
        if (marked.size) {
          await this.repo.addMissing(
            tx,
            expected
              .filter((s) => !marked.has(s.id))
              .map((s) => ({
                ...base,
                studentId: s.id,
                status: 'ABSENT' as const,
                method: 'AUTO' as const,
                checkedInAt: null,
              })),
          );
        }
        await this.repo.closed(tx, id, now);
        await this.tellAbsent(tx, found, expected, parents);
        return true;
      },
      { workspaceId },
    );
  }

  private async tellAbsent(
    tx: Tx,
    { session, group }: SessionOfGroup,
    expected: ExpectedStudent[],
    parents: Map<string, string[]>,
  ): Promise<void> {
    const absent = new Set(
      (await this.repo.records(tx, session.id))
        .filter((r) => r.status === 'ABSENT')
        .map((r) => r.studentId),
    );
    const day = cairoToday(session.startsAt);
    for (const s of expected) {
      if (!absent.has(s.id) || !s.userId) continue;
      // Once per session and student, even if a run is repeated.
      const dedupeKey = `absent:${session.id}:${s.id}`;
      await this.notifier.notify(tx, [s.userId], session.workspaceId, {
        kind: 'CENTER_ABSENT',
        params: { group: group.name, day },
        link: '/learn',
        dedupeKey,
      });
      await this.notifier.notify(tx, parents.get(s.userId) ?? [], session.workspaceId, {
        kind: 'CHILD_ABSENT',
        params: { child: s.fullName, group: group.name, day },
        link: `/family/${s.userId}`,
        dedupeKey,
      });
    }
  }
}
