import { Injectable } from '@nestjs/common';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import type {
  ErasedPerson,
  PersonalDataHolder,
} from '../../identity/application/personal-data.port.js';
import { accessGrants, installmentPlans } from './commerce.schema.js';

/**
 * Access ends with an erased account, so it no longer counts in the teacher's plan, and no more
 * parts of a price are waited for (M11.2). Payments and receipts stay.
 */
@Injectable()
export class CommerceErasure implements PersonalDataHolder {
  async erase(tx: Tx, { id }: ErasedPerson): Promise<void> {
    await tx
      .update(accessGrants)
      .set({ revokedAt: sql`now()`, revokedByUserId: id })
      .where(and(eq(accessGrants.studentUserId, id), isNull(accessGrants.revokedAt)));
    await tx
      .update(installmentPlans)
      .set({ state: 'CANCELLED', closedAt: sql`now()`, closedByUserId: id })
      .where(and(eq(installmentPlans.studentUserId, id), eq(installmentPlans.state, 'ACTIVE')));
  }
}
