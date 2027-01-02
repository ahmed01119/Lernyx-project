import { Injectable } from '@nestjs/common';
import {
  type AttendanceStatus,
  type GroupAttendance,
  type GroupAttendanceFacts,
  MY_RECENT_MARKS,
} from '@edu/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { shownOnPlatform } from '../../../common/request-context/request-context.js';
import { setWorkspaceScope, type Tx } from '../../../database/database.service.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';
import { AttendanceRepository } from '../infrastructure/attendance.repository.js';

const CAME: AttendanceStatus[] = ['PRESENT', 'LATE'];

/**
 * A student's attendance at centers (M5.6c), for other modules (section 7.1): the parent's pages,
 * the weekly message, the performance facts and the data file. Runs in the caller's transaction.
 */
@Injectable()
export class CenterAttendance {
  constructor(private readonly repo: AttendanceRepository) {}

  /**
   * Each center group with marks: of the week `[start, end)` when given, else the year's rate with
   * the latest marks. Call it in the student's own scope; it leaves the scope at the last center.
   */
  async ofStudent(
    tx: Tx,
    userId: string,
    period?: { start: Date; end: Date },
  ): Promise<GroupAttendance[]> {
    const records = (await this.repo.ownRecords(tx, userId)).filter((r) =>
      shownOnPlatform(r.workspaceId),
    );
    if (!records.length) return [];
    const centers = await tx
      .select({ id: workspaces.id, name: workspaces.name, slug: workspaces.slug })
      .from(workspaces)
      .where(
        and(
          inArray(
            workspaces.id,
            records.map((r) => r.workspaceId),
          ),
          eq(workspaces.status, 'ACTIVE'),
        ),
      );
    const out: GroupAttendance[] = [];
    for (const record of records) {
      const center = centers.find((c) => c.id === record.workspaceId);
      if (!center) continue;
      await setWorkspaceScope(tx, record.workspaceId);
      const byGroup = new Map<string, GroupAttendance>();
      for (const m of await this.repo.marksOfStudent(tx, record.id, period)) {
        let g = byGroup.get(m.groupId);
        if (!g) {
          g = {
            center: { slug: center.slug, name: center.name },
            group: { id: m.groupId, name: m.groupName },
            rate: { came: 0, counted: 0 },
            marks: [],
          };
          byGroup.set(m.groupId, g);
        }
        if (m.status !== 'EXCUSED') g.rate.counted += 1;
        if (CAME.includes(m.status)) g.rate.came += 1;
        g.marks.push({ startsAt: m.startsAt.toISOString(), status: m.status });
      }
      for (const g of byGroup.values()) {
        out.push(period ? g : { ...g, marks: g.marks.slice(0, MY_RECENT_MARKS) });
      }
    }
    return out;
  }

  /** In the course's own center scope; null when the student never had a place in its groups. */
  async ofCourse(tx: Tx, userId: string, courseId: string): Promise<GroupAttendanceFacts | null> {
    return (await this.repo.courseMarks(tx, userId, courseId)) ?? null;
  }
}
