import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import type {
  ErasedPerson,
  PersonalDataHolder,
} from '../../identity/application/personal-data.port.js';
import { watchSessions } from './learning.schema.js';

/** What was watched stays; the address and browser it was watched from go (M11.2). */
@Injectable()
export class WatchingErasure implements PersonalDataHolder {
  async erase(tx: Tx, { id }: ErasedPerson): Promise<void> {
    await tx
      .update(watchSessions)
      .set({ ip: null, userAgent: null })
      .where(eq(watchSessions.userId, id));
  }
}
