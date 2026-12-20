import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { books } from '../../content/infrastructure/book.schema.js';
import { courses } from '../../content/infrastructure/content.schema.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

// Sales (M2). Each teacher collects their own money (D4); these tables only say what is for sale,
// for how much, and for how long a buyer keeps it.

export const productKind = pgEnum('product_kind', ['COURSE', 'BOOK']);
export const accessKind = pgEnum('access_kind', ['UNTIL_DATE', 'DAYS', 'FOREVER']);

/**
 * One course or book offered for sale (M2.1). A removed price keeps its row (`on_sale` false) so
 * that sales made at that price keep pointing at it. Prices live only here (D38).
 */
export const products = pgTable(
  'products',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    kind: productKind().notNull(),
    courseId: uuid().references(() => courses.id, { onDelete: 'restrict' }),
    bookId: uuid().references(() => books.id, { onDelete: 'restrict' }),
    pricePiasters: integer().notNull(),
    accessKind: accessKind().notNull(),
    accessUntil: date({ mode: 'string' }),
    accessDays: integer(),
    onSale: boolean().notNull().default(true),
    version: integer().notNull().default(1),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('products_one_per_course')
      .on(t.courseId)
      .where(sql`${t.courseId} is not null`),
    uniqueIndex('products_one_per_book')
      .on(t.bookId)
      .where(sql`${t.bookId} is not null`),
    index().on(t.workspaceId),
    index().on(t.createdByUserId),
    check(
      'products_target',
      sql`(${t.kind} = 'COURSE' and ${t.courseId} is not null and ${t.bookId} is null)
        or (${t.kind} = 'BOOK' and ${t.bookId} is not null and ${t.courseId} is null)`,
    ),
    check('products_price', sql`${t.pricePiasters} between 100 and 10000000`),
    check(
      'products_access',
      sql`(${t.accessKind} = 'UNTIL_DATE' and ${t.accessUntil} is not null and ${t.accessDays} is null)
        or (${t.accessKind} = 'DAYS' and ${t.accessDays} between 1 and 1095 and ${t.accessUntil} is null)
        or (${t.accessKind} = 'FOREVER' and ${t.accessUntil} is null and ${t.accessDays} is null)`,
    ),
  ],
);

export const accessSource = pgEnum('access_source', ['MANUAL', 'CODE', 'RECEIPT']);

/**
 * Who may open which course or book, and until when (M2.1b): the one source of truth for access
 * (D38). Access lasts while `ends_on` (a day on Egypt's calendar) has not passed; null never ends.
 * Revoked grants stay for the record. A student has at most one live grant per course or book,
 * which the service checks under a lock (the end day moves with time, so no index can).
 */
export const accessGrants = pgTable(
  'access_grants',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kind: productKind().notNull(),
    courseId: uuid().references(() => courses.id, { onDelete: 'restrict' }),
    bookId: uuid().references(() => books.id, { onDelete: 'restrict' }),
    endsOn: date({ mode: 'string' }),
    source: accessSource().notNull(),
    // The price in force when granted, if any (sales reports later).
    productId: uuid().references(() => products.id, { onDelete: 'restrict' }),
    note: text(),
    grantedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    revokedAt: timestamptz(),
    revokedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index('access_grants_by_workspace').on(t.workspaceId, t.id.desc()),
    index('access_grants_by_student').on(t.studentUserId, t.workspaceId),
    index().on(t.courseId),
    index().on(t.bookId),
    index().on(t.productId),
    index().on(t.grantedByUserId),
    index().on(t.revokedByUserId),
    check(
      'access_grants_target',
      sql`(${t.kind} = 'COURSE' and ${t.courseId} is not null and ${t.bookId} is null)
        or (${t.kind} = 'BOOK' and ${t.bookId} is not null and ${t.courseId} is null)`,
    ),
    check('access_grants_note', sql`char_length(coalesce(${t.note}, '')) <= 200`),
  ],
);

export type ProductRow = typeof products.$inferSelect;
export type AccessGrantRow = typeof accessGrants.$inferSelect;
