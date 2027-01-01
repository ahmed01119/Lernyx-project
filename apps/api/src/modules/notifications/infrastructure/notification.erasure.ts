import { Injectable } from '@nestjs/common';
import { ERASED_NAME, type NotificationKind } from '@edu/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Tx } from '../../../database/database.service.js';
import type {
  ErasedPerson,
  PersonalDataHolder,
} from '../../identity/application/personal-data.port.js';
import { notifications, pushDevices } from './notification.schema.js';

/** Where another person's name is written in the notification itself. */
const NAMING: { key: 'name' | 'student'; kinds: NotificationKind[] }[] = [
  { key: 'name', kinds: ['FAMILY_LINKED', 'FAMILY_ENDED', 'FAMILY_WEEK'] },
  { key: 'student', kinds: ['FOLLOWUP_DUE', 'WAITLIST_CALL', 'BOOKING_REQUESTED'] },
];

/**
 * An erased account's own notifications go, and its name in other people's (M11.2). These hold the
 * name and not who it was, so one of the same name in an old notification is hidden too.
 */
@Injectable()
export class NotificationErasure implements PersonalDataHolder {
  async erase(tx: Tx, person: ErasedPerson): Promise<void> {
    await tx.delete(notifications).where(eq(notifications.userId, person.id));
    await tx.delete(pushDevices).where(eq(pushDevices.userId, person.id));
    for (const { key, kinds } of NAMING) {
      await tx
        .update(notifications)
        .set({
          params: sql`jsonb_set(${notifications.params}, array[${key}]::text[], to_jsonb(${ERASED_NAME}::text))`,
        })
        .where(
          and(
            inArray(notifications.kind, kinds),
            sql`${notifications.params} ->> ${key}::text = ${person.fullName}`,
          ),
        );
    }
  }
}
