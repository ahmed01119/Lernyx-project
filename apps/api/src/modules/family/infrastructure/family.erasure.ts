import { Injectable } from '@nestjs/common';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import type {
  ErasedPerson,
  PersonalDataHolder,
} from '../../identity/application/personal-data.port.js';
import {
  assistantConsents,
  parentCodes,
  studentGuardians,
  weekMessageOptins,
} from './family.schema.js';

/** Nobody follows an erased account, and it follows nobody (M11.2). */
@Injectable()
export class FamilyErasure implements PersonalDataHolder {
  async erase(tx: Tx, { id }: ErasedPerson): Promise<void> {
    const ended = { endedAt: sql`now()`, endedByUserId: id };
    await tx
      .update(studentGuardians)
      .set(ended)
      .where(
        and(
          or(eq(studentGuardians.studentUserId, id), eq(studentGuardians.guardianUserId, id)),
          isNull(studentGuardians.endedAt),
        ),
      );
    // The assistant's conversations go with the consent (AssistantKeeper).
    await tx
      .update(assistantConsents)
      .set(ended)
      .where(
        and(
          or(eq(assistantConsents.studentUserId, id), eq(assistantConsents.guardianUserId, id)),
          isNull(assistantConsents.endedAt),
        ),
      );
    await tx.delete(parentCodes).where(eq(parentCodes.studentUserId, id));
    await tx.delete(weekMessageOptins).where(eq(weekMessageOptins.userId, id));
  }
}
