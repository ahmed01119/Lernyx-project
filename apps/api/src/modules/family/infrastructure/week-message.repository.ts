import { Injectable } from '@nestjs/common';
import { and, asc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { studentGuardians, weekMessageOptins, weekMessages } from './family.schema.js';

/** Tries at one message, an hour apart. */
const TRIES = 3;

export interface WeekMessageKey {
  guardianUserId: string;
  studentUserId: string;
  week: string;
}

/** Who wants the weekly summary on WhatsApp, and what was sent (M6.3). */
@Injectable()
export class WeekMessageRepository {
  async wants(tx: Tx, userId: string): Promise<boolean> {
    const rows = await tx
      .select({ userId: weekMessageOptins.userId })
      .from(weekMessageOptins)
      .where(eq(weekMessageOptins.userId, userId));
    return rows.length > 0;
  }

  /** False when it was so already. */
  async setWants(tx: Tx, userId: string, on: boolean): Promise<boolean> {
    const rows = on
      ? await tx
          .insert(weekMessageOptins)
          .values({ userId })
          .onConflictDoNothing()
          .returning({ userId: weekMessageOptins.userId })
      : await tx
          .delete(weekMessageOptins)
          .where(eq(weekMessageOptins.userId, userId))
          .returning({ userId: weekMessageOptins.userId });
    return rows.length > 0;
  }

  /** Live links whose parent wants the message and did not get this week's (platform scope). */
  due(tx: Tx, week: string, limit: number): Promise<WeekMessageKey[]> {
    return tx
      .select({
        guardianUserId: studentGuardians.guardianUserId,
        studentUserId: studentGuardians.studentUserId,
        week: sql<string>`${week}`,
      })
      .from(studentGuardians)
      .innerJoin(weekMessageOptins, eq(weekMessageOptins.userId, studentGuardians.guardianUserId))
      .leftJoin(
        weekMessages,
        and(
          eq(weekMessages.guardianUserId, studentGuardians.guardianUserId),
          eq(weekMessages.studentUserId, studentGuardians.studentUserId),
          eq(weekMessages.week, week),
        ),
      )
      .where(and(isNull(studentGuardians.endedAt), or(isNull(weekMessages.status), mayRetry)))
      .orderBy(asc(studentGuardians.id))
      .limit(limit);
  }

  /** Takes the message for this run; false when another run has it. */
  async claim(tx: Tx, key: WeekMessageKey, status: 'SENDING' | 'SKIPPED'): Promise<boolean> {
    const rows = await tx
      .insert(weekMessages)
      .values({ ...key, status })
      .onConflictDoUpdate({
        target: [weekMessages.guardianUserId, weekMessages.studentUserId, weekMessages.week],
        set: { status, attempts: sql`${weekMessages.attempts} + 1` },
        setWhere: mayRetry,
      })
      .returning({ status: weekMessages.status });
    return rows.length > 0;
  }

  async finish(tx: Tx, key: WeekMessageKey, status: 'SENT' | 'FAILED'): Promise<void> {
    await tx
      .update(weekMessages)
      .set({ status })
      .where(
        and(
          eq(weekMessages.guardianUserId, key.guardianUserId),
          eq(weekMessages.studentUserId, key.studentUserId),
          eq(weekMessages.week, key.week),
        ),
      );
  }
}

const mayRetry = and(
  eq(weekMessages.status, 'FAILED'),
  lt(weekMessages.attempts, TRIES),
  lt(weekMessages.updatedAt, sql`now() - interval '1 hour'`),
);
