import { COMPLAINT_TOPICS, FAQ_GAPS, FAQ_STATUSES, type HelpAbout } from '@edu/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { primaryId, timestamps, timestamptz, workspaceId } from '../../../database/columns.js';
import { users } from '../../identity/infrastructure/identity.schema.js';
import { courses, lessons } from '../../content/infrastructure/content.schema.js';
import { workspaces } from '../../workspaces/infrastructure/workspaces.schema.js';

// Support (section 8.2, M4.3, D91, D92). Help requests and complaints (M6.4) share one table (C1):
// every read names the type, as far fewer people see complaints. `student_user_id` is whoever sent
// it, a parent too; only they read it across teachers (RLS). What a request is about is kept as it was when asked (`about`), so it still reads right
// after the lesson or the question changes; `course_id` is there to filter by.

export const ticketType = pgEnum('ticket_type', ['HELP', 'COMPLAINT']);
export const complaintTopic = pgEnum('complaint_topic', COMPLAINT_TOPICS);
export const ticketStatus = pgEnum('ticket_status', ['NEW', 'ANSWERED', 'CLOSED']);
export const ticketEventKind = pgEnum('ticket_event_kind', [
  'CLAIMED',
  'ASSIGNED',
  'UNASSIGNED',
  'ESCALATED',
  'CLOSED',
]);

export const tickets = pgTable(
  'tickets',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    type: ticketType().notNull().default('HELP'),
    status: ticketStatus().notNull().default('NEW'),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    // HELP only.
    courseId: uuid(),
    about: jsonb().$type<HelpAbout>(),
    // COMPLAINT only: what it is about, and the child a parent sent it for.
    topic: complaintTopic(),
    childUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    messageCount: integer().notNull().default(1),
    lastAt: timestamptz().notNull().defaultNow(),
    // The member holding it (M4.3b); null until someone takes it.
    assigneeUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    assignedAt: timestamptz(),
    // Handed over to the teacher (M4.3b); a complaint taken to Lernova (M6.4b).
    escalatedAt: timestamptz(),
    // The team's last answer: an answered request closes on its own after a while.
    answeredAt: timestamptz(),
    // When the team was told the request had waited too long (M4.4a); again after a new message.
    lateToldAt: timestamptz(),
    closedAt: timestamptz(),
    closedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    closedByTimer: boolean().notNull().default(false),
    // When the pictures of a closed request were deleted (D92).
    picturesRemovedAt: timestamptz(),
    // Times AI read it to draft common questions (M10.1): twice at most.
    faqReads: smallint().notNull().default(0),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index('tickets_queue').on(t.workspaceId, t.status, t.lastAt),
    index('tickets_by_student').on(t.studentUserId, t.lastAt),
    index('tickets_open_of_student')
      .on(t.workspaceId, t.studentUserId)
      .where(sql`${t.status} <> 'CLOSED'`),
    index('tickets_waiting')
      .on(t.lastAt)
      .where(sql`${t.status} = 'NEW'`),
    index('tickets_answered')
      .on(t.answeredAt)
      .where(sql`${t.status} = 'ANSWERED'`),
    index('tickets_pictures_to_remove')
      .on(t.closedAt)
      .where(sql`${t.status} = 'CLOSED' and ${t.picturesRemovedAt} is null`),
    index().on(t.closedByUserId),
    index('tickets_held')
      .on(t.workspaceId, t.assigneeUserId)
      .where(sql`${t.status} <> 'CLOSED'`),
    index().on(t.assigneeUserId),
    index('tickets_escalated')
      .on(t.status, t.lastAt)
      .where(sql`${t.type} <> 'HELP' and ${t.escalatedAt} is not null`),
    index('tickets_child')
      .on(t.childUserId)
      .where(sql`${t.childUserId} is not null`),
    check(
      'tickets_type_fields',
      sql`case when ${t.type} = 'HELP'
        then ${t.courseId} is not null and ${t.about} is not null and ${t.topic} is null and ${t.childUserId} is null
        else ${t.courseId} is null and ${t.about} is null and ${t.topic} is not null end`,
    ),
    check('tickets_closed', sql`(${t.status} = 'CLOSED') = (${t.closedAt} is not null)`),
  ],
);

/**
 * The messages of a request, oldest first. A picture's bytes are kept in the media storage under
 * `picture_ref`, with no media file row, so they are not counted in the teacher's storage (D91).
 */
export const ticketMessages = pgTable(
  'ticket_messages',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    ticketId: uuid()
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    // The request's student, so they can read the thread across teachers (RLS).
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    authorUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    fromTeam: boolean().notNull(),
    // Written by Lernova in a complaint taken to it (M6.4b).
    fromPlatform: boolean().notNull().default(false),
    body: text().notNull(),
    pictureRef: text(),
    pictureBytes: integer(),
    // A note for the team only (M4.3b): RLS keeps it from the request's student.
    internal: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [
    index().on(t.ticketId, t.createdAt),
    index().on(t.workspaceId),
    index().on(t.studentUserId),
    index().on(t.authorUserId),
    check('ticket_messages_picture', sql`(${t.pictureRef} is null) = (${t.pictureBytes} is null)`),
    check('ticket_messages_one_side', sql`not (${t.fromTeam} and ${t.fromPlatform})`),
    check('ticket_messages_internal', sql`not ${t.internal} or ${t.fromTeam}`),
  ],
);

/**
 * The history of a request (M4.3b): who took it, gave it, handed it over or closed it. Written
 * once, never changed. `for_student` lines reach the student too (RLS), with no names.
 */
export const ticketEvents = pgTable(
  'ticket_events',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    ticketId: uuid()
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    kind: ticketEventKind().notNull(),
    // Null for the timer.
    actorUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    targetUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    forStudent: boolean().notNull().default(false),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index().on(t.ticketId, t.createdAt),
    index().on(t.workspaceId),
    index().on(t.studentUserId),
    index().on(t.actorUserId),
    index().on(t.targetUserId),
  ],
);

/**
 * The team's saved replies (M4.3b-2, D93): a title to find it by and the words, which may hold
 * `{الاسم}` / `{name}` for the student's first name.
 */
export const cannedResponses = pgTable(
  'canned_responses',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    title: text().notNull(),
    body: text().notNull(),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    updatedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    index().on(t.workspaceId, t.title),
    index().on(t.createdByUserId),
    index().on(t.updatedByUserId),
  ],
);

export const faqStatus = pgEnum('faq_status', FAQ_STATUSES);
export const faqGap = pgEnum('faq_gap', FAQ_GAPS);
export const aiFeature = pgEnum('ai_feature', ['FAQ']);
export const aiRunState = pgEnum('ai_run_state', ['SENDING', 'SENT', 'DONE', 'FAILED']);

/**
 * Common questions of a course (M10.1, D119), or of one of its items with `lesson_id`. Written by
 * the team, or drafted by AI from help requests (`by_ai`, then in `faq_requests`).
 */
export const faqs = pgTable(
  'faqs',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    courseId: uuid()
      .notNull()
      .references(() => courses.id, { onDelete: 'cascade' }),
    // Goes with its item: moved to the whole course, an exam's answers would show to everybody.
    lessonId: uuid().references(() => lessons.id, { onDelete: 'cascade' }),
    status: faqStatus().notNull().default('DRAFT'),
    question: text().notNull(),
    answer: text().notNull(),
    byAi: boolean().notNull().default(false),
    gap: faqGap(),
    // Null while nobody touched what AI drafted.
    updatedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    index('faqs_by_workspace').on(t.workspaceId, t.status, t.id.desc()),
    index('faqs_by_course').on(t.courseId, t.status),
    index().on(t.lessonId),
    index().on(t.updatedByUserId),
    check('faqs_published_answered', sql`${t.status} <> 'PUBLISHED' or ${t.answer} <> ''`),
  ],
);

/** The help requests behind a common question AI drafted. */
export const faqRequests = pgTable(
  'faq_requests',
  {
    faqId: uuid()
      .notNull()
      .references(() => faqs.id, { onDelete: 'cascade' }),
    ticketId: uuid()
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
  },
  (t) => [
    primaryKey({ columns: [t.faqId, t.ticketId] }),
    index().on(t.ticketId),
    index().on(t.workspaceId),
  ],
);

/** The owner's switch for AI (D119): no row, or `faq_drafts` false, sends nothing. */
export const aiSettings = pgTable(
  'ai_settings',
  {
    workspaceId: workspaceId()
      .primaryKey()
      .references(() => workspaces.id, { onDelete: 'restrict' }),
    faqDrafts: boolean().notNull(),
    changedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [index().on(t.changedByUserId)],
);

/**
 * Every request made to an AI provider and what it cost (M10). While it is open the cost is the
 * most it can come to, so the monthly limit also counts what is under way.
 */
export const aiUsage = pgTable(
  'ai_usage',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    feature: aiFeature().notNull(),
    state: aiRunState().notNull().default('SENDING'),
    model: text().notNull(),
    // The provider's name for it, to collect the answer with.
    providerRef: text(),
    // What was sent, in the order the model knows it by.
    ticketIds: uuid().array().notNull(),
    results: integer().notNull().default(0),
    inputTokens: integer().notNull().default(0),
    outputTokens: integer().notNull().default(0),
    // Millionths of a dollar.
    costMicros: integer().notNull(),
    // A short reason for the log, never what was sent.
    error: text(),
    finishedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    index('ai_usage_by_workspace').on(t.workspaceId, t.feature, t.createdAt.desc()),
    index('ai_usage_by_time').on(t.createdAt),
    uniqueIndex('ai_usage_one_open')
      .on(t.workspaceId, t.feature)
      .where(sql`${t.state} in ('SENDING', 'SENT')`),
    check(
      'ai_usage_finished',
      sql`(${t.state} in ('DONE', 'FAILED')) = (${t.finishedAt} is not null)`,
    ),
  ],
);

export type FaqRow = typeof faqs.$inferSelect;
export type AiUsageRow = typeof aiUsage.$inferSelect;
export type TicketRow = typeof tickets.$inferSelect;
export type NewTicketRow = typeof tickets.$inferInsert;
export type TicketMessageRow = typeof ticketMessages.$inferSelect;
export type NewTicketMessageRow = typeof ticketMessages.$inferInsert;
export type TicketEventRow = typeof ticketEvents.$inferSelect;
export type NewTicketEventRow = typeof ticketEvents.$inferInsert;
export type CannedResponseRow = typeof cannedResponses.$inferSelect;
