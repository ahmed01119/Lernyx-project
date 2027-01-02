import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../../database/database.service.js';
import { arrivalStatus } from '../domain/attendance.js';
import { AttendanceRepository, type NewMark } from '../infrastructure/attendance.repository.js';
import { GroupClassRepository } from '../infrastructure/group-class.repository.js';

/** Sessions closed per run; the next run takes the rest. */
const PER_RUN = 500;

/**
 * Run by the worker (M5.6a, D127): an hour after a session ends its attendance closes. A session
 * given online (M7.4) turns its visits into marks, late after the first 15 minutes. Then, if any
 * student was marked at all, those still not marked are absent; a session whose attendance was
 * never taken stays so, and nobody is marked absent for it. A person's mark is never replaced.
 */
@Injectable()
export class AttendanceCloser {
  private readonly logger = new Logger(AttendanceCloser.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly repo: AttendanceRepository,
    private readonly sessions: GroupClassRepository,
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

  private close(id: string, workspaceId: string, now: Date): Promise<boolean> {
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
        return true;
      },
      { workspaceId },
    );
  }
}
