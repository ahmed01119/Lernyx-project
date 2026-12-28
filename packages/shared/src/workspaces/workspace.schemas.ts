import { z } from 'zod';
import { normalizeEgyptianMobile } from '../auth/identifier.js';
import { GRANTABLE_PERMISSIONS, type Permission, type PresetRoleKey } from './permissions.js';

// Contracts of the workspace API (M0.4: teacher application, members, roles, invitations).

/** Words that cannot be a public page address, because the web app or the API uses them. */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'admin',
  'api',
  'app',
  'auth',
  'login',
  'logout',
  'register',
  'signup',
  'me',
  'settings',
  'support',
  'help',
  'about',
  'terms',
  'privacy',
  'pricing',
  'blog',
  'docs',
  'static',
  'assets',
  'learn',
  'w',
  't',
  'c',
  'teacher',
  'teachers',
  'center',
  'centers',
  'student',
  'students',
  'lernyx',
  'lernova',
  'www',
  'mail',
  'status',
  'dashboard',
]);

/** Public page address: `/t/<slug>`. Lower-case Latin letters, digits and single hyphens, 3–40. */
export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'INVALID_SLUG')
  .min(3, 'TOO_SHORT')
  .max(40, 'TOO_LONG')
  .refine((slug) => !RESERVED_SLUGS.has(slug), 'SLUG_RESERVED');

/** Suggests a slug from a name typed in Latin letters; Arabic-only names give an empty suggestion. */
export function suggestSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/[\s-]+/g, '-')
    .slice(0, 40)
    .replace(/-+$/, '');
}

const optionalPhoneSchema = z
  .string()
  .max(30)
  .transform((value, ctx) => {
    const phone = normalizeEgyptianMobile(value);
    if (!phone) {
      ctx.addIssue({ code: 'custom', message: 'INVALID_PHONE' });
      return z.NEVER;
    }
    return phone;
  })
  .optional();

export const teacherApplicationSchema = z.object({
  workspaceName: z.string().trim().min(3, 'TOO_SHORT').max(80, 'TOO_LONG'),
  slug: slugSchema,
  // Contact number shown to the admin while reviewing (WhatsApp is not used yet, D65).
  phone: optionalPhoneSchema,
});
export type TeacherApplicationRequest = z.input<typeof teacherApplicationSchema>;

export const permissionCodeSchema = z.enum(
  GRANTABLE_PERMISSIONS as unknown as [string, ...string[]],
  'INVALID',
);

const uniquePermissions = z
  .array(permissionCodeSchema)
  .max(200)
  .transform((p) => [...new Set(p)]);

export const roleRequestSchema = z.object({
  name: z.string().trim().min(2, 'TOO_SHORT').max(60, 'TOO_LONG'),
  description: z.string().trim().max(200, 'TOO_LONG').optional(),
  permissions: uniquePermissions,
});

export const memberAccessSchema = z.object({
  roleIds: z
    .array(z.uuid('INVALID'))
    .max(20)
    .transform((ids) => [...new Set(ids)]),
  extraPermissions: uniquePermissions,
});

export const invitationRequestSchema = memberAccessSchema.extend({
  email: z
    .email('INVALID')
    .max(254)
    .transform((e) => e.toLowerCase()),
});

export const cursorQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const activityQuerySchema = cursorQuerySchema.extend({
  memberId: z.uuid('INVALID').optional(),
});

// ---- Responses ----

export type WorkspaceStatus = 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED' | 'SUSPENDED';

export interface WorkspaceSummary {
  id: string;
  type: 'TEACHER' | 'CENTER';
  name: string;
  slug: string;
  status: WorkspaceStatus;
  rejectionReason: string | null;
  isOwner: boolean;
  /** Whether the user is a center's teacher there (M5.2); false for the owner. */
  isTeacher?: boolean;
}

/** The signed-in user's access inside the active workspace (`X-Workspace-Id`). */
export interface WorkspaceAccess {
  workspace: WorkspaceSummary;
  memberId: string;
  /** A center's teacher (M5.2): sees the courses linked to them only. */
  isTeacher: boolean;
  permissions: Permission[];
  /** Subscription state: the web app shows warnings and hides selling when it is EXPIRED. */
  subscription: { state: 'TRIAL' | 'ACTIVE' | 'GRACE' | 'EXPIRED' | 'NONE'; endsAt: string | null };
}

export interface RoleSummary {
  id: string;
  name: string;
  description: string | null;
  presetKey: PresetRoleKey | null;
  permissions: string[];
  memberCount: number;
}

export interface MemberSummary {
  id: string;
  userId: string;
  fullName: string;
  email: string | null;
  isOwner: boolean;
  /** A center's teacher (M5.2): counted against the teachers limit, not the staff one. */
  isTeacher: boolean;
  roles: { id: string; name: string; presetKey: PresetRoleKey | null }[];
  extraPermissions: string[];
  joinedAt: string;
  lastActiveAt: string | null;
}

/** Assistant places of the plan (M4.1): open invitations hold a place until answered (D68). */
export interface StaffSeats {
  used: number;
  pending: number;
  limit: number;
}

export interface InvitationSummary {
  id: string;
  workspace: { id: string; name: string; slug: string };
  email: string;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'REVOKED' | 'EXPIRED';
  roleIds: string[];
  extraPermissions: string[];
  expiresAt: string;
  createdAt: string;
}

export interface ActivityEntry {
  id: string;
  occurredAt: string;
  memberId: string | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
}

export interface StaffOverviewEntry {
  memberId: string;
  fullName: string;
  roles: string[];
  lastActiveAt: string | null;
  actionsLast7Days: number;
  actionsLast30Days: number;
  topActions: { action: string; count: number }[];
}

export const slugQuerySchema = z.object({
  slug: z.string().max(100),
  // The application the address is for: the user's own one keeps its address when edited.
  type: z.enum(['TEACHER', 'CENTER']).default('TEACHER'),
});

/** The signed-in teacher's own application (one per account, D65). */
export interface TeacherApplication {
  workspace: WorkspaceSummary;
  contactPhone: string | null;
  submittedAt: string;
  reviewedAt: string | null;
}

export interface SlugAvailability {
  slug: string;
  available: boolean;
  /** Why it cannot be used: a field error code (TAKEN, INVALID_SLUG, SLUG_RESERVED, ...). */
  reason: string | null;
}

/** Everything the role editor needs: grantable groups, owner-only codes and preset contents. */
export interface PermissionCatalog {
  groups: Record<string, readonly string[]>;
  ownerOnly: readonly string[];
  presets: Record<string, readonly string[]>;
}
