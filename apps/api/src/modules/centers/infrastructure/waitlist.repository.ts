import { Injectable } from '@nestjs/common';
import { and, asc, count, eq, gt, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { gradeLevels, subjects } from '../../taxonomy/infrastructure/taxonomy.schema.js';
import { centerStudents, groupWaitlist, studyGroups, type WaitlistRow } from './centers.schema.js';

/** Open entries: still waiting, or holding an offered place. */
const OPEN = ['WAITING', 'OFFERED'] as const;

/** A center's waitlists (M5.5b). Runs in the caller's transaction, in the center's scope. */
@Injectable()
export class WaitlistRepository {
  /** Places held now by offers that have not ended, per group. */
  async heldCounts(tx: Tx, groupIds: string[], now: Date): Promise<Map<string, number>> {
    if (!groupIds.length) return new Map();
    const rows = await tx
      .select({ groupId: groupWaitlist.groupId, n: count() })
      .from(groupWaitlist)
      .where(
        and(
          inArray(groupWaitlist.groupId, groupIds),
          eq(groupWaitlist.status, 'OFFERED'),
          gt(groupWaitlist.offerExpiresAt, now),
        ),
      )
      .groupBy(groupWaitlist.groupId);
    return new Map(rows.map((r) => [r.groupId, r.n]));
  }

  async find(tx: Tx, id: string): Promise<WaitlistRow | undefined> {
    const [row] = await tx.select().from(groupWaitlist).where(eq(groupWaitlist.id, id));
    return row;
  }

  async openFor(tx: Tx, groupId: string, studentId: string): Promise<WaitlistRow | undefined> {
    const [row] = await tx
      .select()
      .from(groupWaitlist)
      .where(
        and(
          eq(groupWaitlist.groupId, groupId),
          eq(groupWaitlist.studentId, studentId),
          inArray(groupWaitlist.status, [...OPEN]),
        ),
      );
    return row;
  }

  async insert(
    tx: Tx,
    data: Pick<WaitlistRow, 'workspaceId' | 'groupId' | 'studentId' | 'createdByUserId'>,
  ): Promise<WaitlistRow> {
    const [row] = await tx.insert(groupWaitlist).values(data).returning();
    return row;
  }

  /** The group's open entries, first come first: offered ones and those waiting. */
  async openEntries(tx: Tx, groupId: string) {
    return tx
      .select({
        id: groupWaitlist.id,
        studentId: centerStudents.id,
        fullName: centerStudents.fullName,
        phone: centerStudents.phone,
        userId: centerStudents.userId,
        status: groupWaitlist.status,
        offerExpiresAt: groupWaitlist.offerExpiresAt,
        createdAt: groupWaitlist.createdAt,
      })
      .from(groupWaitlist)
      .innerJoin(centerStudents, eq(centerStudents.id, groupWaitlist.studentId))
      .where(and(eq(groupWaitlist.groupId, groupId), inArray(groupWaitlist.status, [...OPEN])))
      .orderBy(asc(groupWaitlist.createdAt), asc(groupWaitlist.id));
  }

  /** The first one still waiting, with who they are. */
  async firstWaiting(tx: Tx, groupId: string) {
    const [row] = await tx
      .select({
        id: groupWaitlist.id,
        studentId: groupWaitlist.studentId,
        fullName: centerStudents.fullName,
        userId: centerStudents.userId,
      })
      .from(groupWaitlist)
      .innerJoin(centerStudents, eq(centerStudents.id, groupWaitlist.studentId))
      .where(and(eq(groupWaitlist.groupId, groupId), eq(groupWaitlist.status, 'WAITING')))
      .orderBy(asc(groupWaitlist.createdAt), asc(groupWaitlist.id))
      .limit(1);
    return row;
  }

  async offer(tx: Tx, id: string, now: Date, expiresAt: Date): Promise<void> {
    await tx
      .update(groupWaitlist)
      .set({ status: 'OFFERED', offeredAt: now, offerExpiresAt: expiresAt })
      .where(eq(groupWaitlist.id, id));
  }

  /** Ends an open entry: the student got the place, declined, let it run out or was removed. */
  async close(
    tx: Tx,
    id: string,
    status: 'ENROLLED' | 'DECLINED' | 'EXPIRED' | 'REMOVED',
  ): Promise<void> {
    await tx
      .update(groupWaitlist)
      .set({ status, decidedAt: new Date() })
      .where(and(eq(groupWaitlist.id, id), inArray(groupWaitlist.status, [...OPEN])));
  }

  /** Offers of the group that ran out become EXPIRED; returns how many. */
  async expire(tx: Tx, groupId: string, now: Date): Promise<number> {
    const rows = await tx
      .update(groupWaitlist)
      .set({ status: 'EXPIRED', decidedAt: now })
      .where(
        and(
          eq(groupWaitlist.groupId, groupId),
          eq(groupWaitlist.status, 'OFFERED'),
          lte(groupWaitlist.offerExpiresAt, now),
        ),
      )
      .returning({ id: groupWaitlist.id });
    return rows.length;
  }

  /** Groups with an offer that ran out, across centers (the worker, in the platform scope). */
  async groupsWithEndedOffers(tx: Tx, now: Date, limit: number) {
    return tx
      .selectDistinct({ workspaceId: groupWaitlist.workspaceId, groupId: groupWaitlist.groupId })
      .from(groupWaitlist)
      .where(and(eq(groupWaitlist.status, 'OFFERED'), lte(groupWaitlist.offerExpiresAt, now)))
      .limit(limit);
  }

  /** Offers to these records that have not ended, with what the student needs to decide. */
  async offersOf(tx: Tx, studentIds: string[], now: Date) {
    if (!studentIds.length) return [];
    return tx
      .select({
        id: groupWaitlist.id,
        expiresAt: groupWaitlist.offerExpiresAt,
        groupId: studyGroups.id,
        groupName: studyGroups.name,
        mode: studyGroups.mode,
        teacherUserId: studyGroups.teacherUserId,
        subjectAr: subjects.nameAr,
        subjectEn: subjects.nameEn,
        gradeAr: gradeLevels.nameAr,
        gradeEn: gradeLevels.nameEn,
      })
      .from(groupWaitlist)
      .innerJoin(studyGroups, eq(studyGroups.id, groupWaitlist.groupId))
      .innerJoin(subjects, eq(subjects.id, studyGroups.subjectId))
      .innerJoin(gradeLevels, eq(gradeLevels.id, studyGroups.gradeLevelId))
      .where(
        and(
          inArray(groupWaitlist.studentId, studentIds),
          eq(groupWaitlist.status, 'OFFERED'),
          gt(groupWaitlist.offerExpiresAt, now),
          isNull(studyGroups.archivedAt),
        ),
      )
      .orderBy(sql`${groupWaitlist.offerExpiresAt} asc`);
  }
}
