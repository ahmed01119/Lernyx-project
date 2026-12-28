import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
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

// Workspaces & membership (section 8.2, D36, D65–D67).

export const workspaceType = pgEnum('workspace_type', ['TEACHER', 'CENTER']);
export const workspaceStatus = pgEnum('workspace_status', [
  'PENDING_APPROVAL',
  'ACTIVE',
  'REJECTED',
  'SUSPENDED',
]);

/**
 * The tenant itself. Not row-level secured (it has no `workspace_id`): the application reads a
 * workspace only after checking membership, and public pages read only public fields.
 */
export const workspaces = pgTable(
  'workspaces',
  {
    id: primaryId(),
    type: workspaceType().notNull(),
    name: text().notNull(),
    // Public page address, unique on the platform among live workspaces.
    slug: text().notNull(),
    status: workspaceStatus().notNull().default('PENDING_APPROVAL'),
    ownerUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    // Contact number given in the application (optional while WhatsApp is postponed, D65).
    contactPhone: text(),
    // A center's governorate, from its application (M5.1); null for teachers.
    governorate: text(),
    submittedAt: timestamptz().notNull().defaultNow(),
    reviewedAt: timestamptz(),
    reviewedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    rejectionReason: text(),
    settings: jsonb().notNull().default({}),
    deletedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('workspaces_slug_unique')
      .on(t.slug)
      .where(sql`${t.deletedAt} is null`),
    // One teacher workspace per account (D65).
    uniqueIndex('workspaces_one_teacher_per_owner')
      .on(t.ownerUserId)
      .where(sql`${t.type} = 'TEACHER' and ${t.deletedAt} is null`),
    // One center per account for now (M5.1, D96).
    uniqueIndex('workspaces_one_center_per_owner')
      .on(t.ownerUserId)
      .where(sql`${t.type} = 'CENTER' and ${t.deletedAt} is null`),
    index('workspaces_review_queue').on(t.status, t.submittedAt),
    index('workspaces_reviewed_by')
      .on(t.reviewedByUserId)
      .where(sql`${t.reviewedByUserId} is not null`),
  ],
);

// SUSPENDED: a center's teacher stopped by the center (M5.2); kept for history, can come back.
export const memberStatus = pgEnum('member_status', ['ACTIVE', 'REMOVED', 'SUSPENDED']);

/**
 * Staff of a workspace. The owner holds every permission; everyone else gets the union of their
 * roles' permissions and their own extra permissions (D66).
 */
export const workspaceMembers = pgTable(
  'workspace_members',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    isOwner: boolean().notNull().default(false),
    status: memberStatus().notNull().default('ACTIVE'),
    extraPermissions: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    lastActiveAt: timestamptz(),
    removedAt: timestamptz(),
    // A center's teacher (M5.2, D97), with the subjects and grades they teach there.
    isTeacher: boolean().notNull().default(false),
    teacherSubjectIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    teacherGradeLevelIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    suspendedAt: timestamptz(),
    // A center's teacher on its public page (M5.4a): hidden, and the place the center set
    // (null comes after, by when they joined).
    publicHidden: boolean().notNull().default(false),
    publicPosition: smallint(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('workspace_members_active_unique')
      .on(t.workspaceId, t.userId)
      .where(sql`${t.status} = 'ACTIVE'`),
    index('workspace_members_by_user').on(t.userId),
  ],
);

/** Named permission sets. Presets are created with each workspace and stay editable. */
export const workspaceRoles = pgTable(
  'workspace_roles',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    description: text(),
    presetKey: text(),
    permissions: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    ...timestamps,
  },
  (t) => [uniqueIndex('workspace_roles_name_unique').on(t.workspaceId, t.name)],
);

/** A member can hold several roles (D66). */
export const workspaceMemberRoles = pgTable(
  'workspace_member_roles',
  {
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    memberId: uuid()
      .notNull()
      .references(() => workspaceMembers.id, { onDelete: 'cascade' }),
    roleId: uuid()
      .notNull()
      .references(() => workspaceRoles.id, { onDelete: 'cascade' }),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.memberId, t.roleId] }),
    index().on(t.roleId),
    index().on(t.workspaceId),
  ],
);

export const invitationStatus = pgEnum('invitation_status', [
  'PENDING',
  'ACCEPTED',
  'DECLINED',
  'REVOKED',
]);

/** Staff invitations, by email until WhatsApp is enabled (D66). Expiry is derived from `expires_at`. */
export const workspaceInvitations = pgTable(
  'workspace_invitations',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    email: text().notNull(),
    roleIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    extraPermissions: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    status: invitationStatus().notNull().default('PENDING'),
    // An invitation to teach in a center (M5.2): the member joins as a teacher with this profile.
    asTeacher: boolean().notNull().default(false),
    teacherSubjectIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    teacherGradeLevelIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    invitedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    acceptedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    expiresAt: timestamptz().notNull(),
    respondedAt: timestamptz(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (t) => [
    index('workspace_invitations_by_email')
      .on(t.email)
      .where(sql`${t.status} = 'PENDING'`),
    index().on(t.workspaceId, t.createdAt.desc()),
    index().on(t.invitedByUserId),
    index('workspace_invitations_accepted_by')
      .on(t.acceptedByUserId)
      .where(sql`${t.acceptedByUserId} is not null`),
  ],
);

export const workspaceStudentStatus = pgEnum('workspace_student_status', [
  'ACTIVE',
  'REMOVED',
  'BANNED',
]);

/**
 * A student's membership in a workspace (D50). Rows are created when the student first buys or
 * redeems a code (M2); M0.4 uses them to scope device removal (AU2).
 */
export const workspaceStudents = pgTable(
  'workspace_students',
  {
    id: primaryId(),
    workspaceId: workspaceId().references(() => workspaces.id, { onDelete: 'restrict' }),
    studentUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    status: workspaceStudentStatus().notNull().default('ACTIVE'),
    joinedAt: timestamptz().notNull().defaultNow(),
    removedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('workspace_students_unique').on(t.workspaceId, t.studentUserId),
    index('workspace_students_by_student').on(t.studentUserId),
    index().on(t.workspaceId, t.status, t.joinedAt),
  ],
);

export type WorkspaceRow = typeof workspaces.$inferSelect;
export type MemberRow = typeof workspaceMembers.$inferSelect;
export type RoleRow = typeof workspaceRoles.$inferSelect;
export type InvitationRow = typeof workspaceInvitations.$inferSelect;
