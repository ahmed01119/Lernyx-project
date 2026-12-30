import { sql } from 'drizzle-orm';
import {
  bit,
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

export const accessCodeState = pgEnum('access_code_state', ['AVAILABLE', 'REDEEMED', 'DISABLED']);

/**
 * A batch of prepaid codes for one course or book (M2.2, D8), with the access a code gives from
 * the day it is used, and an optional last day to use it.
 */
export const accessCodeBatches = pgTable(
  'access_code_batches',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    kind: productKind().notNull(),
    courseId: uuid().references(() => courses.id, { onDelete: 'restrict' }),
    bookId: uuid().references(() => books.id, { onDelete: 'restrict' }),
    // The price in force when the batch was made, if any (sales reports later).
    productId: uuid().references(() => products.id, { onDelete: 'restrict' }),
    label: text().notNull(),
    accessKind: accessKind().notNull(),
    accessUntil: date({ mode: 'string' }),
    accessDays: integer(),
    redeemBy: date({ mode: 'string' }),
    count: integer().notNull(),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index('access_code_batches_by_workspace').on(t.workspaceId, t.id.desc()),
    index().on(t.courseId),
    index().on(t.bookId),
    index().on(t.productId),
    index().on(t.createdByUserId),
    check(
      'access_code_batches_target',
      sql`(${t.kind} = 'COURSE' and ${t.courseId} is not null and ${t.bookId} is null)
        or (${t.kind} = 'BOOK' and ${t.bookId} is not null and ${t.courseId} is null)`,
    ),
    check(
      'access_code_batches_access',
      sql`(${t.accessKind} = 'UNTIL_DATE' and ${t.accessUntil} is not null and ${t.accessDays} is null)
        or (${t.accessKind} = 'DAYS' and ${t.accessDays} between 1 and 1095 and ${t.accessUntil} is null)
        or (${t.accessKind} = 'FOREVER' and ${t.accessUntil} is null and ${t.accessDays} is null)`,
    ),
    check('access_code_batches_count', sql`${t.count} between 1 and 500`),
    check('access_code_batches_label', sql`char_length(${t.label}) between 1 and 80`),
  ],
);

/**
 * One prepaid code. Never stored in the clear: `code_hash` (keyed HMAC, unique across the
 * platform) finds it when typed; `code_sealed` (encrypted) lets the team print it again;
 * `tail` (its last four characters) tells codes apart on screen.
 */
export const accessCodes = pgTable(
  'access_codes',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    batchId: uuid()
      .notNull()
      .references(() => accessCodeBatches.id, { onDelete: 'restrict' }),
    codeHash: text().notNull(),
    codeSealed: text().notNull(),
    tail: text().notNull(),
    state: accessCodeState().notNull().default('AVAILABLE'),
    redeemedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    redeemedAt: timestamptz(),
    grantId: uuid().references(() => accessGrants.id, { onDelete: 'restrict' }),
    disabledAt: timestamptz(),
    disabledByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('access_codes_hash').on(t.codeHash),
    index('access_codes_by_batch').on(t.batchId, t.id),
    index().on(t.workspaceId),
    index().on(t.redeemedByUserId),
    index().on(t.grantId),
    index().on(t.disabledByUserId),
    check('access_codes_tail', sql`char_length(${t.tail}) = 4`),
    check(
      'access_codes_state',
      sql`(${t.state} = 'REDEEMED') = (${t.redeemedAt} is not null and ${t.redeemedByUserId} is not null)
        and (${t.state} = 'DISABLED') = (${t.disabledAt} is not null)`,
    ),
  ],
);

export const transferMethod = pgEnum('transfer_method', ['INSTAPAY', 'VODAFONE_CASH']);

/**
 * Where a teacher's students send money (M2.3). Only the owner changes them. An account is closed,
 * never deleted: a student may have sent money to it just before.
 */
export const transferAccounts = pgTable(
  'transfer_accounts',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    method: transferMethod().notNull(),
    account: text().notNull(),
    holderName: text().notNull(),
    active: boolean().notNull().default(true),
    version: integer().notNull().default(1),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('transfer_accounts_once').on(t.workspaceId, t.method, t.account),
    index().on(t.createdByUserId),
    check('transfer_accounts_account', sql`char_length(${t.account}) between 1 and 80`),
    check('transfer_accounts_holder', sql`char_length(${t.holderName}) between 1 and 80`),
  ],
);

export const paymentState = pgEnum('payment_state', [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
]);
export const rejectReason = pgEnum('payment_reject_reason', [
  'AMOUNT_SHORT',
  'UNCLEAR',
  'NOT_RECEIVED',
  'OTHER',
]);

export const couponKind = pgEnum('coupon_kind', ['PERCENT', 'AMOUNT']);
export const couponIssue = pgEnum('coupon_issue', ['CLOSED', 'EXPIRED', 'USED_UP', 'ALREADY_USED']);

/**
 * A discount many students may use while paying (M8.1). For one course or book, or for everything
 * when neither is set. Closed, never deleted: payments made with it point at it. Its uses are the
 * payments waiting or accepted with it, so a refused one frees its place by itself.
 */
export const coupons = pgTable(
  'coupons',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    code: text().notNull(),
    kind: couponKind().notNull(),
    percent: integer(),
    amountPiasters: integer(),
    courseId: uuid().references(() => courses.id, { onDelete: 'restrict' }),
    bookId: uuid().references(() => books.id, { onDelete: 'restrict' }),
    oncePerStudent: boolean().notNull(),
    maxUses: integer(),
    expiresOn: date({ mode: 'string' }),
    active: boolean().notNull().default(true),
    version: integer().notNull().default(1),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('coupons_code').on(t.workspaceId, t.code),
    index().on(t.courseId),
    index().on(t.bookId),
    index().on(t.createdByUserId),
    check('coupons_code_form', sql`${t.code} ~ '^[A-Z0-9]{3,20}$'`),
    check(
      'coupons_discount',
      sql`(${t.kind} = 'PERCENT' and ${t.percent} is not null and ${t.percent} between 1 and 99 and ${t.amountPiasters} is null)
        or (${t.kind} = 'AMOUNT' and ${t.amountPiasters} is not null and ${t.amountPiasters} between 100 and 10000000 and ${t.percent} is null)`,
    ),
    check('coupons_target', sql`${t.courseId} is null or ${t.bookId} is null`),
    check('coupons_max_uses', sql`${t.maxUses} between 1 and 100000`),
  ],
);

/** Size of each half of a receipt picture's fingerprint; see `domain/receipt-image.ts`. */
export const FINGERPRINT_BITS = 128 * 192;

/**
 * A student's payment by transfer (M2.3): the price and access terms when it was sent, where the
 * money went, the receipt, and the team's answer. One row for the order, the payment and the
 * receipt together; they part ways when online payment comes (M8).
 */
export const paymentRequests = pgTable(
  'payment_requests',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kind: productKind().notNull(),
    courseId: uuid().references(() => courses.id, { onDelete: 'restrict' }),
    bookId: uuid().references(() => books.id, { onDelete: 'restrict' }),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'restrict' }),
    // What the student was to send: the price, less the coupon's discount (M8.1).
    pricePiasters: integer().notNull(),
    couponId: uuid().references(() => coupons.id, { onDelete: 'restrict' }),
    couponCode: text(),
    discountPiasters: integer().notNull().default(0),
    // The coupon had stopped working when the receipt came; told to the reviewer.
    couponIssue: couponIssue(),
    accessKind: accessKind().notNull(),
    accessUntil: date({ mode: 'string' }),
    accessDays: integer(),
    transferAccountId: uuid()
      .notNull()
      .references(() => transferAccounts.id, { onDelete: 'restrict' }),
    // Copied from the account, which its owner may change later.
    method: transferMethod().notNull(),
    paidTo: text().notNull(),
    sender: text().notNull(),
    reference: text().notNull(),
    // The picture's key in the private media storage, and its fingerprint to find near copies:
    // clear edges, and the faint ones around them.
    imageRef: text().notNull(),
    imageBytes: integer().notNull(),
    imageMarks: bit({ dimensions: FINGERPRINT_BITS }).notNull(),
    imageFaint: bit({ dimensions: FINGERPRINT_BITS }).notNull(),
    state: paymentState().notNull().default('PENDING'),
    rejectReason: rejectReason(),
    reviewNote: text(),
    reviewedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    reviewedAt: timestamptz(),
    grantId: uuid().references(() => accessGrants.id, { onDelete: 'restrict' }),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index('payment_requests_by_state').on(t.workspaceId, t.state, t.id),
    index('payment_requests_by_student').on(t.studentUserId, t.id.desc()),
    index('payment_requests_by_reference').on(t.workspaceId, t.reference),
    uniqueIndex('payment_requests_reference_once')
      .on(t.workspaceId, t.reference)
      .where(sql`${t.state} = 'APPROVED'`),
    uniqueIndex('payment_requests_one_pending_course')
      .on(t.studentUserId, t.courseId)
      .where(sql`${t.state} = 'PENDING' and ${t.courseId} is not null`),
    uniqueIndex('payment_requests_one_pending_book')
      .on(t.studentUserId, t.bookId)
      .where(sql`${t.state} = 'PENDING' and ${t.bookId} is not null`),
    index().on(t.courseId),
    index().on(t.bookId),
    index().on(t.productId),
    index().on(t.transferAccountId),
    index().on(t.couponId),
    index().on(t.reviewedByUserId),
    index().on(t.grantId),
    check(
      'payment_requests_target',
      sql`(${t.kind} = 'COURSE' and ${t.courseId} is not null and ${t.bookId} is null)
        or (${t.kind} = 'BOOK' and ${t.bookId} is not null and ${t.courseId} is null)`,
    ),
    check(
      'payment_requests_access',
      sql`(${t.accessKind} = 'UNTIL_DATE' and ${t.accessUntil} is not null and ${t.accessDays} is null)
        or (${t.accessKind} = 'DAYS' and ${t.accessDays} between 1 and 1095 and ${t.accessUntil} is null)
        or (${t.accessKind} = 'FOREVER' and ${t.accessUntil} is null and ${t.accessDays} is null)`,
    ),
    check(
      'payment_requests_coupon',
      sql`(${t.couponId} is null) = (${t.couponCode} is null)
        and (${t.couponId} is null) = (${t.discountPiasters} = 0)
        and ${t.discountPiasters} >= 0
        and (${t.couponIssue} is null or ${t.couponId} is not null)`,
    ),
    check(
      'payment_requests_state',
      sql`(${t.state} in ('APPROVED', 'REJECTED')) = (${t.reviewedAt} is not null and ${t.reviewedByUserId} is not null)
        and (${t.state} = 'APPROVED') = (${t.grantId} is not null)
        and (${t.state} = 'REJECTED') = (${t.rejectReason} is not null)`,
    ),
    check(
      'payment_requests_texts',
      sql`char_length(${t.reference}) between 6 and 40
        and char_length(${t.sender}) between 3 and 80
        and char_length(coalesce(${t.reviewNote}, '')) <= 300`,
    ),
  ],
);

export type CouponRow = typeof coupons.$inferSelect;
export type TransferAccountRow = typeof transferAccounts.$inferSelect;
export type PaymentRequestRow = typeof paymentRequests.$inferSelect;
export type ProductRow = typeof products.$inferSelect;
export type AccessCodeBatchRow = typeof accessCodeBatches.$inferSelect;
export type AccessCodeRow = typeof accessCodes.$inferSelect;
export type AccessGrantRow = typeof accessGrants.$inferSelect;
