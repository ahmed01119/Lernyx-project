import { index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { timestamptz, workspaceId } from '../../../database/columns.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

/** Students the owner stopped the assistant for (M10.4a, D122). Deleted when it is given back. */
export const assistantStops = pgTable(
  'assistant_stops',
  {
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    byUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.studentUserId] }),
    index().on(t.studentUserId),
    index().on(t.byUserId),
  ],
);
