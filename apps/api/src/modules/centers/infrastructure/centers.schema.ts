import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { courses } from '../../content/infrastructure/content.schema.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import {
  academicYears,
  gradeLevels,
  subjects,
} from '../../taxonomy/infrastructure/taxonomy.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

// Centers (section 8.2, M5.1, D96): a center's branches and the rooms in each.

/**
 * A center's branch. Archived instead of deleted, because groups, sessions and attendance will
 * point at it (M5.3+); an archived branch does not count against the plan's limit.
 */
export const branches = pgTable(
  'branches',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    // A code from GOVERNORATES in the shared package.
    governorate: text().notNull(),
    area: text(),
    address: text(),
    phone: text(),
    mapUrl: text(),
    archivedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    // Rooms point at (id, workspace_id), so a room cannot sit in another center's branch.
    unique('branches_id_workspace').on(t.id, t.workspaceId),
    uniqueIndex('branches_name_unique')
      .on(t.workspaceId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    index().on(t.workspaceId, t.createdAt),
    check('branches_name', sql`char_length(${t.name}) between 2 and 60`),
  ],
);

/** A room in a branch, with its seats (M5.3 warns when a group is larger). */
export const rooms = pgTable(
  'rooms',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    branchId: uuid().notNull(),
    name: text().notNull(),
    seats: integer().notNull(),
    archivedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    // Groups and sessions point at (id, workspace_id), so they cannot use another center's room.
    unique('rooms_id_workspace').on(t.id, t.workspaceId),
    foreignKey({
      name: 'rooms_branch_fk',
      columns: [t.branchId, t.workspaceId],
      foreignColumns: [branches.id, branches.workspaceId],
    }).onDelete('restrict'),
    uniqueIndex('rooms_name_unique')
      .on(t.branchId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    index().on(t.branchId, t.workspaceId),
    index().on(t.workspaceId),
    check('rooms_seats', sql`${t.seats} between 1 and 500`),
    check('rooms_name', sql`char_length(${t.name}) between 1 and 40`),
  ],
);

export const groupMode = pgEnum('group_mode', ['IN_PERSON', 'ONLINE', 'BOTH']);
export const groupPayment = pgEnum('group_payment', ['MONTHLY', 'PER_SESSION', 'FREE_WITH_COURSE']);

/**
 * A center's group (M5.3, D98): one teacher, one subject and grade, in a branch, for the current
 * academic year. Archived instead of deleted, because attendance and payments will point at it.
 */
export const studyGroups = pgTable(
  'study_groups',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    teacherUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    subjectId: uuid()
      .notNull()
      .references(() => subjects.id, { onDelete: 'restrict' }),
    gradeLevelId: uuid()
      .notNull()
      .references(() => gradeLevels.id, { onDelete: 'restrict' }),
    branchId: uuid().notNull(),
    // The usual room; none for an online group.
    roomId: uuid(),
    capacity: integer().notNull(),
    mode: groupMode().notNull(),
    paymentType: groupPayment().notNull(),
    // Kept now, collected at the desk later (M5.6).
    pricePiasters: integer(),
    courseId: uuid().references(() => courses.id, { onDelete: 'restrict' }),
    academicYearId: uuid()
      .notNull()
      .references(() => academicYears.id, { onDelete: 'restrict' }),
    // Shown on the center's public page (M5.4a).
    listed: boolean().notNull().default(true),
    archivedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    unique('study_groups_id_workspace').on(t.id, t.workspaceId),
    foreignKey({
      name: 'study_groups_branch_fk',
      columns: [t.branchId, t.workspaceId],
      foreignColumns: [branches.id, branches.workspaceId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'study_groups_room_fk',
      columns: [t.roomId, t.workspaceId],
      foreignColumns: [rooms.id, rooms.workspaceId],
    }).onDelete('restrict'),
    index().on(t.workspaceId, t.branchId),
    index().on(t.workspaceId, t.teacherUserId),
    check('study_groups_name', sql`char_length(${t.name}) between 2 and 80`),
    check('study_groups_capacity', sql`${t.capacity} between 1 and 500`),
    check(
      'study_groups_payment',
      sql`(${t.paymentType} = 'FREE_WITH_COURSE') = (${t.courseId} is not null)
        and (${t.paymentType} = 'FREE_WITH_COURSE') = (${t.pricePiasters} is null)`,
    ),
    check('study_groups_room', sql`(${t.mode} = 'ONLINE') = (${t.roomId} is null)`),
  ],
);

/** A weekly slot of a group, in Cairo time; its sessions are made from it (M5.3). */
export const groupSlots = pgTable(
  'group_slots',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    groupId: uuid().notNull(),
    // 0 is Sunday, as PostgreSQL's dow counts.
    weekday: smallint().notNull(),
    startMinute: smallint().notNull(),
    durationMinutes: smallint().notNull(),
    roomId: uuid(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'group_slots_group_fk',
      columns: [t.groupId, t.workspaceId],
      foreignColumns: [studyGroups.id, studyGroups.workspaceId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'group_slots_room_fk',
      columns: [t.roomId, t.workspaceId],
      foreignColumns: [rooms.id, rooms.workspaceId],
    }).onDelete('restrict'),
    index().on(t.groupId, t.workspaceId),
    index().on(t.workspaceId),
    check('group_slots_weekday', sql`${t.weekday} between 0 and 6`),
    check(
      'group_slots_time',
      sql`${t.startMinute} >= 0 and ${t.durationMinutes} between 30 and 300
        and ${t.startMinute} + ${t.durationMinutes} <= 1440`,
    ),
  ],
);

/**
 * One meeting of a group, made from its slots until the end of the academic year (M5.3). The
 * room and teacher are copied so the database refuses a double booking (exclusion constraints in
 * migration 0037); attendance will point at sessions (M5.7). A changed slot replaces the sessions
 * still to come and leaves past ones as they were.
 */
/** A session made by the weekly slots, one given in place of a cancelled one, or one added (M5.7). */
export const sessionKind = pgEnum('session_kind', ['REGULAR', 'MAKEUP', 'EXTRA']);

export const groupSessions = pgTable(
  'group_sessions',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    groupId: uuid().notNull(),
    slotId: uuid().references(() => groupSlots.id, { onDelete: 'set null' }),
    teacherUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    roomId: uuid(),
    startsAt: timestamptz().notNull(),
    endsAt: timestamptz().notNull(),
    // The session in the online room (M7.4), as in `live_classes`: first and last opening, its
    // end, and the worker's marks.
    liveStartedAt: timestamptz(),
    liveOpenedAt: timestamptz(),
    liveEndedAt: timestamptz(),
    remindedAt: timestamptz(),
    hostSeenAt: timestamptz(),
    // When the worker closed its attendance (M5.6a): the rest marked absent, online visits noted.
    attendanceClosedAt: timestamptz(),
    // Cancelled (M5.7): kept, so the slots never make it again; it frees its room and teacher.
    cancelledAt: timestamptz(),
    cancelledByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    cancelReason: text(),
    kind: sessionKind().notNull().default('REGULAR'),
    /** The cancelled session a make-up is given in place of. */
    makeupForId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('group_sessions_id_workspace').on(t.id, t.workspaceId),
    foreignKey({
      name: 'group_sessions_group_fk',
      columns: [t.groupId, t.workspaceId],
      foreignColumns: [studyGroups.id, studyGroups.workspaceId],
    }).onDelete('cascade'),
    foreignKey({
      name: 'group_sessions_room_fk',
      columns: [t.roomId, t.workspaceId],
      foreignColumns: [rooms.id, rooms.workspaceId],
    }).onDelete('restrict'),
    index().on(t.groupId, t.startsAt),
    index().on(t.workspaceId, t.startsAt),
    // What the worker looks for every minute, in all centers.
    index('group_sessions_to_remind')
      .on(t.startsAt)
      .where(sql`${t.remindedAt} is null`),
    index('group_sessions_live')
      .on(t.liveOpenedAt)
      .where(sql`${t.liveOpenedAt} is not null and ${t.liveEndedAt} is null`),
    index('group_sessions_to_close')
      .on(t.endsAt)
      .where(sql`${t.attendanceClosedAt} is null`),
    foreignKey({
      name: 'group_sessions_makeup_fk',
      columns: [t.makeupForId, t.workspaceId],
      foreignColumns: [t.id, t.workspaceId],
    }).onDelete('restrict'),
    // One make-up at a time for a cancelled session.
    uniqueIndex('group_sessions_one_makeup')
      .on(t.makeupForId)
      .where(sql`${t.makeupForId} is not null and ${t.cancelledAt} is null`),
    index('group_sessions_cancelled_by')
      .on(t.cancelledByUserId)
      .where(sql`${t.cancelledByUserId} is not null`),
    check(
      'group_sessions_cancelled',
      sql`(${t.cancelledAt} is null) = (${t.cancelledByUserId} is null)
        and (${t.cancelReason} is null or ${t.cancelledAt} is not null)`,
    ),
    check('group_sessions_makeup', sql`(${t.kind} = 'MAKEUP') = (${t.makeupForId} is not null)`),
    check('group_sessions_time', sql`${t.endsAt} > ${t.startsAt}`),
    check(
      'group_sessions_live_times',
      sql`(${t.liveStartedAt} is null) = (${t.liveOpenedAt} is null)
        and (${t.liveEndedAt} is null or ${t.liveOpenedAt} is not null)`,
    ),
  ],
);

/**
 * A student's visit to a session's online room (M7.4), one row per connection, as `live_visits`.
 */
export const groupSessionVisits = pgTable(
  'group_session_visits',
  {
    sessionId: uuid().notNull(),
    connection: text().notNull(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    joinedAt: timestamptz().notNull(),
    lastSeenAt: timestamptz().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.connection] }),
    foreignKey({
      name: 'group_session_visits_session_fk',
      columns: [t.sessionId, t.workspaceId],
      foreignColumns: [groupSessions.id, groupSessions.workspaceId],
    }).onDelete('cascade'),
    index().on(t.workspaceId),
    index().on(t.userId),
  ],
);

/**
 * A student of a center (M5.5a, D103), known by phone. The desk can register a student who has no
 * account yet; `user_id` is filled when an account with that phone exists, or when the student
 * signs up and verifies that phone later (claimed on their first visit to "my groups").
 */
export const centerStudents = pgTable(
  'center_students',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    fullName: text().notNull(),
    // E.164 (+2010…).
    phone: text().notNull(),
    userId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    // The center's own number for the student (M5.6a, C5): from 1001, never reused.
    studentNumber: integer().notNull(),
    // What the card's QR holds; a new card gets a new code, so a lost one stops working.
    cardCode: text().notNull(),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('center_students_id_workspace').on(t.id, t.workspaceId),
    uniqueIndex('center_students_number_unique').on(t.workspaceId, t.studentNumber),
    uniqueIndex('center_students_card_unique').on(t.workspaceId, t.cardCode),
    uniqueIndex('center_students_phone_unique').on(t.workspaceId, t.phone),
    index('center_students_by_phone')
      .on(t.phone)
      .where(sql`${t.userId} is null`),
    index('center_students_by_user')
      .on(t.userId)
      .where(sql`${t.userId} is not null`),
    index().on(t.createdByUserId),
    check('center_students_name', sql`char_length(${t.fullName}) between 2 and 80`),
  ],
);

export const enrollmentStatus = pgEnum('enrollment_status', ['ACTIVE', 'ENDED']);
/** Why a place ended (M5.5c): the desk's choice, or a transfer to another group. */
export const enrollmentEndReason = pgEnum('enrollment_end_reason', [
  'SCHEDULE',
  'MONEY',
  'MOVED_AWAY',
  'OTHER',
  'TRANSFER',
]);

/**
 * A student's place in a group (M5.5a). One active place per student and group; a place that
 * ends (withdrawal, transfer: M5.5c) stays as history.
 */
export const groupEnrollments = pgTable(
  'group_enrollments',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    groupId: uuid().notNull(),
    studentId: uuid().notNull(),
    status: enrollmentStatus().notNull().default('ACTIVE'),
    startedAt: timestamptz().notNull().defaultNow(),
    endedAt: timestamptz(),
    endReason: enrollmentEndReason(),
    endNote: text(),
    endedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    /** Where a transferred student went. */
    transferredToGroupId: uuid(),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    check(
      'group_enrollments_end',
      sql`(${t.status} = 'ENDED') = (${t.endedAt} is not null)
        and (${t.status} = 'ENDED') = (${t.endReason} is not null)
        and (${t.endReason} = 'TRANSFER') = (${t.transferredToGroupId} is not null)
        and char_length(${t.endNote}) <= 200`,
    ),
    foreignKey({
      name: 'group_enrollments_moved_fk',
      columns: [t.transferredToGroupId, t.workspaceId],
      foreignColumns: [studyGroups.id, studyGroups.workspaceId],
    }).onDelete('restrict'),
    index().on(t.transferredToGroupId),
    index().on(t.endedByUserId),
    foreignKey({
      name: 'group_enrollments_group_fk',
      columns: [t.groupId, t.workspaceId],
      foreignColumns: [studyGroups.id, studyGroups.workspaceId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'group_enrollments_student_fk',
      columns: [t.studentId, t.workspaceId],
      foreignColumns: [centerStudents.id, centerStudents.workspaceId],
    }).onDelete('restrict'),
    uniqueIndex('group_enrollments_one_active')
      .on(t.groupId, t.studentId)
      .where(sql`${t.status} = 'ACTIVE'`),
    index().on(t.groupId, t.workspaceId, t.status),
    index().on(t.studentId, t.workspaceId),
    index().on(t.workspaceId, t.status),
    index().on(t.createdByUserId),
  ],
);

export const attendanceStatus = pgEnum('attendance_status', [
  'PRESENT',
  'LATE',
  'ABSENT',
  'EXCUSED',
]);
/** How a mark was made: by hand, by the student's number or card, from the online room, or by the worker. */
export const attendanceMethod = pgEnum('attendance_method', [
  'HAND',
  'NUMBER',
  'CARD',
  'ONLINE',
  'AUTO',
]);

/**
 * A student's attendance at one session (M5.6a, D127). Kept for good, like the places: a student
 * who leaves the group keeps their history. The worker's marks have no member.
 */
export const attendanceRecords = pgTable(
  'attendance_records',
  {
    sessionId: uuid().notNull(),
    studentId: uuid().notNull(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    status: attendanceStatus().notNull(),
    method: attendanceMethod().notNull(),
    // When the student came in: the mark's time, or their first visit online; none when absent.
    checkedInAt: timestamptz(),
    markedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.studentId] }),
    foreignKey({
      name: 'attendance_records_session_fk',
      columns: [t.sessionId, t.workspaceId],
      foreignColumns: [groupSessions.id, groupSessions.workspaceId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'attendance_records_student_fk',
      columns: [t.studentId, t.workspaceId],
      foreignColumns: [centerStudents.id, centerStudents.workspaceId],
    }).onDelete('restrict'),
    index().on(t.studentId, t.workspaceId),
    index().on(t.workspaceId),
    index().on(t.markedByUserId),
    check(
      'attendance_records_method',
      sql`(${t.markedByUserId} is null) = (${t.method} in ('ONLINE', 'AUTO'))`,
    ),
  ],
);

export const waitlistStatus = pgEnum('waitlist_status', [
  'WAITING',
  'OFFERED',
  'ENROLLED',
  'DECLINED',
  'EXPIRED',
  'REMOVED',
]);

/**
 * A student waiting for a place in a full group (M5.5b, D104), first come first served. When a
 * place frees, the first one waiting is offered it for 24 hours and the place is held meanwhile.
 * Ended entries stay as history.
 */
export const groupWaitlist = pgTable(
  'group_waitlist',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    groupId: uuid().notNull(),
    studentId: uuid().notNull(),
    status: waitlistStatus().notNull().default('WAITING'),
    offeredAt: timestamptz(),
    offerExpiresAt: timestamptz(),
    decidedAt: timestamptz(),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: 'group_waitlist_group_fk',
      columns: [t.groupId, t.workspaceId],
      foreignColumns: [studyGroups.id, studyGroups.workspaceId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'group_waitlist_student_fk',
      columns: [t.studentId, t.workspaceId],
      foreignColumns: [centerStudents.id, centerStudents.workspaceId],
    }).onDelete('restrict'),
    uniqueIndex('group_waitlist_one_open')
      .on(t.groupId, t.studentId)
      .where(sql`${t.status} in ('WAITING', 'OFFERED')`),
    index().on(t.groupId, t.workspaceId, t.status, t.createdAt),
    index().on(t.studentId, t.workspaceId),
    index('group_waitlist_offers_due')
      .on(t.offerExpiresAt)
      .where(sql`${t.status} = 'OFFERED'`),
    index().on(t.createdByUserId),
    check(
      'group_waitlist_offer',
      sql`(${t.status} <> 'OFFERED' or ${t.offerExpiresAt} is not null)
        and (${t.offeredAt} is null) = (${t.offerExpiresAt} is null)`,
    ),
  ],
);

export type BranchRow = typeof branches.$inferSelect;
export type NewBranchRow = typeof branches.$inferInsert;
export type RoomRow = typeof rooms.$inferSelect;
export type NewRoomRow = typeof rooms.$inferInsert;
export type StudyGroupRow = typeof studyGroups.$inferSelect;
export type NewStudyGroupRow = typeof studyGroups.$inferInsert;
export type GroupSlotRow = typeof groupSlots.$inferSelect;
export type GroupSessionRow = typeof groupSessions.$inferSelect;
export type CenterStudentRow = typeof centerStudents.$inferSelect;
export const bookingKind = pgEnum('booking_kind', ['PLACE', 'WAITLIST']);
export const bookingStatus = pgEnum('booking_status', [
  'PENDING',
  'CONFIRMED',
  'WAITLISTED',
  'DECLINED',
  'CANCELLED',
  'EXPIRED',
]);

/**
 * A student's request from the center's page for a place in a group, or for its waitlist when it
 * was full (M5.5d, D106). It holds no place: the desk confirms (a place or the waitlist) or
 * declines; the student may cancel; unanswered, it ends after 7 days.
 */
export const groupBookings = pgTable(
  'group_bookings',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    groupId: uuid().notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    fullName: text().notNull(),
    /** E.164: the account's confirmed phone, or the one typed with the request. */
    phone: text().notNull(),
    kind: bookingKind().notNull(),
    status: bookingStatus().notNull().default('PENDING'),
    declineReason: text(),
    decidedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    decidedAt: timestamptz(),
    expiresAt: timestamptz().notNull(),
    ...timestamps,
  },
  (t) => [
    check(
      'group_bookings_text',
      sql`char_length(${t.fullName}) between 2 and 80 and char_length(${t.declineReason}) <= 200`,
    ),
    check('group_bookings_decided', sql`(${t.status} = 'PENDING') = (${t.decidedAt} is null)`),
    foreignKey({
      name: 'group_bookings_group_fk',
      columns: [t.groupId, t.workspaceId],
      foreignColumns: [studyGroups.id, studyGroups.workspaceId],
    }).onDelete('restrict'),
    uniqueIndex('group_bookings_one_pending')
      .on(t.groupId, t.userId)
      .where(sql`${t.status} = 'PENDING'`),
    index().on(t.workspaceId, t.status, t.createdAt),
    index().on(t.groupId, t.workspaceId),
    index().on(t.userId, t.status),
    index('group_bookings_due')
      .on(t.expiresAt)
      .where(sql`${t.status} = 'PENDING'`),
    index().on(t.decidedByUserId),
  ],
);

/** A month of a monthly group, or a session attended in a per-session group (M5.8, D129). */
export const dueKind = pgEnum('center_due_kind', ['MONTH', 'SESSION']);
export const centerPaymentMethod = pgEnum('center_payment_method', ['CASH', 'TRANSFER']);

/**
 * What a student owes a center for a place (M5.8, D129), at the group's price when it is made:
 * a whole month of a monthly group for each month of the place, or each session attended (present
 * or late) in a per-session group. Made as they fall due; receipts pay them oldest first, so what
 * is paid is worked out, never stored. A session due goes when its mark no longer counts.
 */
export const centerDues = pgTable(
  'center_dues',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    studentId: uuid().notNull(),
    groupId: uuid().notNull(),
    enrollmentId: uuid().notNull(),
    kind: dueKind().notNull(),
    // The first day of the month, for a month.
    month: date({ mode: 'string' }),
    sessionId: uuid(),
    // When it fell due: the month's first moment in Cairo, or the session's start. Orders payment.
    dueOn: timestamptz().notNull(),
    amountPiasters: integer().notNull(),
    discountPiasters: integer().notNull().default(0),
    discountReason: text(),
    discountedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('center_dues_id_workspace').on(t.id, t.workspaceId),
    foreignKey({
      name: 'center_dues_student_fk',
      columns: [t.studentId, t.workspaceId],
      foreignColumns: [centerStudents.id, centerStudents.workspaceId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'center_dues_group_fk',
      columns: [t.groupId, t.workspaceId],
      foreignColumns: [studyGroups.id, studyGroups.workspaceId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'center_dues_session_fk',
      columns: [t.sessionId, t.workspaceId],
      foreignColumns: [groupSessions.id, groupSessions.workspaceId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'center_dues_enrollment_fk',
      columns: [t.enrollmentId],
      foreignColumns: [groupEnrollments.id],
    }).onDelete('restrict'),
    uniqueIndex('center_dues_one_month')
      .on(t.enrollmentId, t.month)
      .where(sql`${t.month} is not null`),
    uniqueIndex('center_dues_one_session')
      .on(t.studentId, t.sessionId)
      .where(sql`${t.sessionId} is not null`),
    index().on(t.studentId, t.workspaceId, t.dueOn),
    index().on(t.groupId, t.workspaceId),
    index().on(t.sessionId),
    index().on(t.discountedByUserId),
    check(
      'center_dues_kind',
      sql`(${t.kind} = 'MONTH') = (${t.month} is not null)
        and (${t.kind} = 'SESSION') = (${t.sessionId} is not null)`,
    ),
    check(
      'center_dues_money',
      sql`${t.amountPiasters} > 0 and ${t.discountPiasters} between 0 and ${t.amountPiasters}
        and (${t.discountPiasters} > 0) = (${t.discountReason} is not null)
        and (${t.discountPiasters} > 0) = (${t.discountedByUserId} is not null)
        and char_length(${t.discountReason}) <= 200`,
    ),
  ],
);

/**
 * Money a student paid at the desk (M5.8, D129), numbered in the center from 1. Never deleted: a
 * receipt written by mistake is voided with a reason, and no longer pays anything.
 */
export const centerReceipts = pgTable(
  'center_receipts',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    number: integer().notNull(),
    studentId: uuid().notNull(),
    amountPiasters: integer().notNull(),
    method: centerPaymentMethod().notNull(),
    note: text(),
    branchId: uuid(),
    collectedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    voidedAt: timestamptz(),
    voidedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    voidReason: text(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('center_receipts_number_unique').on(t.workspaceId, t.number),
    foreignKey({
      name: 'center_receipts_student_fk',
      columns: [t.studentId, t.workspaceId],
      foreignColumns: [centerStudents.id, centerStudents.workspaceId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'center_receipts_branch_fk',
      columns: [t.branchId, t.workspaceId],
      foreignColumns: [branches.id, branches.workspaceId],
    }).onDelete('restrict'),
    index().on(t.studentId, t.workspaceId),
    index().on(t.workspaceId, t.createdAt),
    index().on(t.branchId),
    index().on(t.collectedByUserId),
    index().on(t.voidedByUserId),
    check(
      'center_receipts_money',
      sql`${t.amountPiasters} > 0 and ${t.number} > 0 and char_length(${t.note}) <= 200`,
    ),
    check(
      'center_receipts_void',
      sql`(${t.voidedAt} is null) = (${t.voidedByUserId} is null)
        and (${t.voidedAt} is null) = (${t.voidReason} is null)
        and char_length(${t.voidReason}) <= 200`,
    ),
  ],
);

export type GroupEnrollmentRow = typeof groupEnrollments.$inferSelect;
export type AttendanceRow = typeof attendanceRecords.$inferSelect;
export type WaitlistRow = typeof groupWaitlist.$inferSelect;
export type BookingRow = typeof groupBookings.$inferSelect;
export type CenterDueRow = typeof centerDues.$inferSelect;
export type CenterReceiptRow = typeof centerReceipts.$inferSelect;
