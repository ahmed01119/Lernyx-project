import { Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import { type AssistantConsentRow, assistantConsents } from './family.schema.js';

/** Parents' leave for the student's assistant (M10.4a). Seen in the scope of its two people. */
@Injectable()
export class AssistantConsentRepository {
  /** The student's live one, whichever parent gave it. Run in the student's scope. */
  async live(tx: Tx, studentUserId: string): Promise<AssistantConsentRow | undefined> {
    const [row] = await tx
      .select()
      .from(assistantConsents)
      .where(
        and(eq(assistantConsents.studentUserId, studentUserId), isNull(assistantConsents.endedAt)),
      );
    return row;
  }

  async give(
    tx: Tx,
    row: Pick<AssistantConsentRow, 'studentUserId' | 'guardianUserId' | 'wordsVersion'>,
  ): Promise<void> {
    await tx.insert(assistantConsents).values(row);
  }

  /** Ends the live one, or only one this parent gave. False when there was none. */
  async end(
    tx: Tx,
    studentUserId: string,
    endedByUserId: string,
    guardianUserId?: string,
  ): Promise<boolean> {
    const rows = await tx
      .update(assistantConsents)
      .set({ endedAt: sql`now()`, endedByUserId })
      .where(
        and(
          eq(assistantConsents.studentUserId, studentUserId),
          guardianUserId ? eq(assistantConsents.guardianUserId, guardianUserId) : undefined,
          isNull(assistantConsents.endedAt),
        ),
      )
      .returning({ id: assistantConsents.id });
    return rows.length > 0;
  }
}
