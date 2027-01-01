import { Injectable } from '@nestjs/common';
import { ERASED_NAME } from '@edu/shared';
import { eq, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import type {
  ErasedPerson,
  PersonalDataHolder,
} from '../../identity/application/personal-data.port.js';
import { centerStudents, groupBookings } from './centers.schema.js';

/**
 * The name and phone a center has from an account that is erased (M11.2). Attendance and what was
 * paid at the desk stay. The phone is unique in a center, so what replaces it is too.
 */
@Injectable()
export class CenterErasure implements PersonalDataHolder {
  async erase(tx: Tx, { id }: ErasedPerson): Promise<void> {
    await tx
      .update(centerStudents)
      .set({ fullName: ERASED_NAME, phone: sql`'erased-' || ${centerStudents.id}` })
      .where(eq(centerStudents.userId, id));
    await tx
      .update(groupBookings)
      .set({ fullName: ERASED_NAME, phone: 'erased' })
      .where(eq(groupBookings.userId, id));
  }
}
