// Permission catalog for workspace staff (section 10.3, D66). Codes are `module.resource.action`.
// The catalog covers every module of the full scope, so roles can be set up once; a permission
// whose module is not built yet simply has no endpoint behind it until that milestone lands.
// Never rename a code once released (stored in roles and member grants).

export const PERMISSION_GROUPS = {
  workspace: ['workspace.settings.view', 'workspace.settings.edit', 'workspace.public_page.edit'],
  members: ['members.view', 'members.invite', 'members.edit', 'members.remove', 'roles.manage'],
  staff: ['staff.activity.view', 'staff.performance.view'],
  students: [
    'students.view',
    'students.edit',
    'students.remove',
    'students.ban',
    'students.device.view',
    'students.device.remove',
    'students.access.manage',
    'students.progress.view',
    'students.notes.manage',
    'students.export',
  ],
  content: [
    'content.course.view',
    'content.course.create',
    'content.course.edit',
    'content.course.delete',
    'content.lesson.publish',
    'content.media.upload',
    'content.book.view',
    'content.book.manage',
  ],
  commerce: [
    'commerce.product.manage',
    'commerce.price.edit',
    'commerce.code.view',
    'commerce.code.generate',
    'commerce.code.export',
    'commerce.receipt.view',
    'commerce.receipt.approve',
    'commerce.order.view',
    'commerce.refund',
    'commerce.coupon.manage',
  ],
  assessment: [
    'assessment.exam.view',
    'assessment.exam.manage',
    'assessment.question.manage',
    'assessment.assignment.manage',
    'assessment.grade',
    'assessment.result.view',
    // Giving one student more attempts at an exam (M4.4b, D94).
    'assessment.attempt.grant',
  ],
  learning: [
    'learning.task.manage',
    'learning.alert.view',
    'learning.alert.manage',
    'learning.followup.manage',
  ],
  support: [
    'support.ticket.view',
    'support.ticket.reply',
    'support.ticket.assign',
    'support.ticket.close',
    // Complaints (M6.4, D107): in no teacher preset, as they may be about the team.
    'support.complaint.manage',
  ],
  notifications: ['notifications.announcement.send'],
  reports: ['reports.view', 'reports.export', 'reports.financial.view'],
  audit: ['audit.log.view'],
  centers: [
    'centers.branch.manage',
    'centers.group.manage',
    'centers.schedule.manage',
    'centers.attendance.mark',
    'centers.attendance.edit',
    'centers.import',
    // M5.2 (D97): the center's teachers, every group (without it a member sees only the groups
    // they teach), registering students, and cash collection (used from M5.4 and M5.7).
    'centers.teacher.manage',
    'centers.group.view_all',
    'centers.student.register',
    'centers.payment.collect',
    'centers.payment.view',
    // M5.8 (D129): discounts, and voiding a receipt after the day it was written.
    'centers.payment.adjust',
  ],
  live: ['live.session.manage'],
  reviews: ['reviews.reply'],
  ai: ['ai.assistant.use'],
} as const;

export type PermissionGroup = keyof typeof PERMISSION_GROUPS;
export type GrantablePermission = (typeof PERMISSION_GROUPS)[PermissionGroup][number];

/**
 * Held only by the workspace owner; never grantable to staff (section 10.3). The accounts students
 * send money to are among them, so nobody else can put their own number there (M2.3).
 */
export const OWNER_ONLY_PERMISSIONS = [
  'billing.manage',
  'ownership.transfer',
  'commerce.transfer_account.manage',
  // The platform under the teacher's own name (M2.5): their brand, so the owner's alone.
  'workspace.own_platform.manage',
] as const;
export type OwnerOnlyPermission = (typeof OWNER_ONLY_PERMISSIONS)[number];

export type Permission = GrantablePermission | OwnerOnlyPermission;

export const GRANTABLE_PERMISSIONS: readonly GrantablePermission[] =
  Object.values(PERMISSION_GROUPS).flat();

export const ALL_PERMISSIONS: readonly Permission[] = [
  ...GRANTABLE_PERMISSIONS,
  ...OWNER_ONLY_PERMISSIONS,
];

const grantable = new Set<string>(GRANTABLE_PERMISSIONS);
export function isGrantablePermission(code: string): code is GrantablePermission {
  return grantable.has(code);
}

/**
 * Preset roles created in every new workspace (D66, D67). Owners can edit or delete them and
 * create their own. The web app shows a translated name for each preset key.
 */
export const PRESET_ROLES = {
  SUPPORT: [
    'support.ticket.view',
    'support.ticket.reply',
    'support.ticket.close',
    'students.view',
    'students.progress.view',
    'students.device.view',
    'learning.alert.view',
  ],
  FINANCE: [
    'students.access.manage',
    'commerce.receipt.view',
    'commerce.receipt.approve',
    'commerce.code.view',
    'commerce.code.generate',
    'commerce.order.view',
    'reports.financial.view',
    'students.view',
  ],
  GRADING: [
    'assessment.exam.view',
    'assessment.grade',
    'assessment.result.view',
    'students.view',
    'students.progress.view',
  ],
  CONTENT: [
    'content.course.view',
    'content.course.create',
    'content.course.edit',
    'content.lesson.publish',
    'content.media.upload',
    'content.book.view',
    'content.book.manage',
  ],
  STUDENT_AFFAIRS: [
    'students.view',
    'students.edit',
    'students.device.view',
    'students.device.remove',
    'students.notes.manage',
    'learning.alert.view',
    'learning.followup.manage',
    'assessment.attempt.grant',
  ],
  SUPERVISOR: ['staff.activity.view', 'staff.performance.view', 'members.view'],
} as const satisfies Record<string, readonly GrantablePermission[]>;

/**
 * Preset roles of a center (M5.2, D97), created instead of the teacher presets. Editable like them.
 * The manager holds everything staff can hold; the owner-only permissions stay the owner's.
 */
export const CENTER_PRESET_ROLES = {
  MANAGER: GRANTABLE_PERMISSIONS,
  TEACHER: [
    'content.course.view',
    'content.course.create',
    'content.course.edit',
    'content.lesson.publish',
    'content.media.upload',
    'content.book.view',
    'students.view',
    'students.progress.view',
    'assessment.exam.view',
    'assessment.exam.manage',
    'assessment.question.manage',
    'assessment.assignment.manage',
    'assessment.grade',
    'assessment.result.view',
    'centers.attendance.mark',
    'learning.alert.view',
  ],
  RECEPTION: [
    'students.view',
    'students.edit',
    'centers.student.register',
    'centers.group.view_all',
    'centers.group.manage',
    'centers.schedule.manage',
    'centers.attendance.mark',
    'centers.payment.collect',
    'centers.payment.view',
  ],
  ACCOUNTANT: [
    'students.view',
    'centers.group.view_all',
    'centers.payment.view',
    'commerce.receipt.view',
    'commerce.order.view',
    'reports.view',
    'reports.financial.view',
    'reports.export',
  ],
} as const satisfies Record<string, readonly GrantablePermission[]>;

export type CenterPresetRoleKey = keyof typeof CENTER_PRESET_ROLES;
export type PresetRoleKey = keyof typeof PRESET_ROLES | CenterPresetRoleKey;

/** The preset roles a new workspace of this type starts with. */
export function presetRolesFor(
  type: 'TEACHER' | 'CENTER',
): Record<string, readonly GrantablePermission[]> {
  return type === 'CENTER' ? CENTER_PRESET_ROLES : PRESET_ROLES;
}

/**
 * English names stored with the presets. While a preset role keeps its stored name, the web app
 * shows a translated one for its key; a name the owner changed is shown as written.
 */
export const PRESET_ROLE_NAMES: Record<PresetRoleKey, string> = {
  SUPPORT: 'Support',
  FINANCE: 'Finance',
  GRADING: 'Grading',
  CONTENT: 'Content',
  STUDENT_AFFAIRS: 'Student affairs',
  SUPERVISOR: 'Supervisor',
  MANAGER: 'Manager',
  TEACHER: 'Teacher',
  RECEPTION: 'Reception',
  ACCOUNTANT: 'Accountant',
};
