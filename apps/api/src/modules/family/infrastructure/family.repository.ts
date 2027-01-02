import { Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { parentCodes, type StudentGuardianRow, studentGuardians } from './family.schema.js';

/** Parent codes and who follows whom (M6.1). Row-level security limits links to their two people. */
@Injectable()
export class FamilyRepository {
  /** Serialises changes to one person's links, so two at once cannot pass a limit. */
  async lock(tx: Tx, userId: string): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`family:${userId}`}, 0))`);
  }

  /** Replaces the student's unused code. */
  async saveCode(tx: Tx, studentUserId: string, codeHash: string, expiresAt: Date): Promise<void> {
    await tx
      .insert(parentCodes)
      .values({ studentUserId, codeHash, expiresAt })
      .onConflictDoUpdate({ target: parentCodes.studentUserId, set: { codeHash, expiresAt } });
  }

  async codeExpiry(tx: Tx, studentUserId: string): Promise<Date | null> {
    const [row] = await tx
      .select({ expiresAt: parentCodes.expiresAt })
      .from(parentCodes)
      .where(
        and(eq(parentCodes.studentUserId, studentUserId), gt(parentCodes.expiresAt, sql`now()`)),
      );
    return row?.expiresAt ?? null;
  }

  /** The student whose live code this is, locked so that it is used once. */
  async studentOfCode(tx: Tx, codeHash: string): Promise<string | undefined> {
    const [row] = await tx
      .select({ studentUserId: parentCodes.studentUserId })
      .from(parentCodes)
      .where(and(eq(parentCodes.codeHash, codeHash), gt(parentCodes.expiresAt, sql`now()`)))
      .for('update');
    return row?.studentUserId;
  }

  async deleteCode(tx: Tx, studentUserId: string): Promise<void> {
    await tx.delete(parentCodes).where(eq(parentCodes.studentUserId, studentUserId));
  }

  async link(tx: Tx, studentUserId: string, guardianUserId: string): Promise<StudentGuardianRow> {
    const [row] = await tx
      .insert(studentGuardians)
      .values({ studentUserId, guardianUserId })
      .returning();
    return row;
  }

  /** Live links of a student (their parents), oldest first. */
  parentsOf(tx: Tx, studentUserId: string): Promise<StudentGuardianRow[]> {
    return this.live(tx, eq(studentGuardians.studentUserId, studentUserId));
  }

  /** Live links of these students (their parents). */
  parentsOfMany(tx: Tx, studentUserIds: string[]): Promise<StudentGuardianRow[]> {
    if (!studentUserIds.length) return Promise.resolve([]);
    return this.live(tx, inArray(studentGuardians.studentUserId, studentUserIds));
  }

  /** Live links of a parent (their children), oldest first. */
  childrenOf(tx: Tx, guardianUserId: string): Promise<StudentGuardianRow[]> {
    return this.live(tx, eq(studentGuardians.guardianUserId, guardianUserId));
  }

  async find(
    tx: Tx,
    studentUserId: string,
    guardianUserId: string,
  ): Promise<StudentGuardianRow | undefined> {
    const [row] = await this.live(
      tx,
      and(
        eq(studentGuardians.studentUserId, studentUserId),
        eq(studentGuardians.guardianUserId, guardianUserId),
      ),
    );
    return row;
  }

  /** False when no live link was there. */
  async end(
    tx: Tx,
    studentUserId: string,
    guardianUserId: string,
    endedByUserId: string,
  ): Promise<boolean> {
    const rows = await tx
      .update(studentGuardians)
      .set({ endedAt: sql`now()`, endedByUserId })
      .where(
        and(
          eq(studentGuardians.studentUserId, studentUserId),
          eq(studentGuardians.guardianUserId, guardianUserId),
          isNull(studentGuardians.endedAt),
        ),
      )
      .returning({ id: studentGuardians.id });
    return rows.length > 0;
  }

  /** Live links in id order, a page at a time, for the worker (platform scope). */
  liveAfter(tx: Tx, after: string | undefined, limit: number): Promise<StudentGuardianRow[]> {
    return tx
      .select()
      .from(studentGuardians)
      .where(
        and(isNull(studentGuardians.endedAt), after ? gt(studentGuardians.id, after) : undefined),
      )
      .orderBy(asc(studentGuardians.id))
      .limit(limit);
  }

  private live(tx: Tx, where: ReturnType<typeof and>): Promise<StudentGuardianRow[]> {
    return tx
      .select()
      .from(studentGuardians)
      .where(and(where, isNull(studentGuardians.endedAt)))
      .orderBy(asc(studentGuardians.createdAt), asc(studentGuardians.id));
  }
}
