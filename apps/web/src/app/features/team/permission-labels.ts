import { PRESET_ROLE_NAMES, type PresetRoleKey } from '@edu/shared';

/**
 * Permissions whose screens are not built yet. They can be given now (preset roles hold some), and
 * the picker marks them "coming soon" so nobody expects them to do anything today. Remove a code
 * here when its milestone lands.
 */
export const COMING_PERMISSIONS: ReadonlySet<string> = new Set([
  'students.edit',
  'students.remove',
  'students.ban',
  'students.progress.view',
  'students.notes.manage',
  'students.export',
  'commerce.product.manage',
  'commerce.order.view',
  'commerce.refund',
  'commerce.coupon.manage',
  'assessment.exam.view',
  'assessment.exam.manage',
  'assessment.question.manage',
  'assessment.assignment.manage',
  'learning.task.manage',
  'learning.alert.view',
  'learning.alert.manage',
  'learning.followup.manage',
  'support.ticket.view',
  'support.ticket.reply',
  'support.ticket.assign',
  'support.ticket.close',
  'notifications.announcement.send',
  'reports.view',
  'reports.export',
  'reports.financial.view',
  'audit.log.view',
  'centers.branch.manage',
  'centers.group.manage',
  'centers.schedule.manage',
  'centers.attendance.mark',
  'centers.attendance.edit',
  'centers.import',
  'live.session.manage',
  'ai.assistant.use',
]);

/** Translation key of a permission's label (`team.perm.<code with underscores>`). */
export function permissionKey(code: string): string {
  return `team.perm.${code.replaceAll('.', '_')}`;
}

/**
 * A role's name as shown: a preset that keeps its stored English name is shown translated; a name
 * the owner changed is shown as written. Returns a translation key or the name itself.
 */
export function roleLabel(role: { name: string; presetKey: PresetRoleKey | null }): {
  key: string | null;
  text: string;
} {
  if (role.presetKey && PRESET_ROLE_NAMES[role.presetKey] === role.name) {
    return { key: `team.preset.${role.presetKey}`, text: role.name };
  }
  return { key: null, text: role.name };
}
