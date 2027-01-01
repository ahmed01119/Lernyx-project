import { STUDENT_DEVICES } from '@edu/shared';

// Account rules that depend on the kind of user (D19, D51 AU4, D63).

export const STUDENT_DEVICE_LIMIT = STUDENT_DEVICES;

const DAY_SECONDS = 24 * 60 * 60;
export const STUDENT_SESSION_DAYS = 60;
export const STAFF_SESSION_DAYS = 14;

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

export type AccountRole = 'STUDENT' | 'PARENT' | 'TEACHER' | 'ASSISTANT' | 'PLATFORM_ADMIN';

/** What the platform knows about the user's roles when signing in. */
export interface AccountKind {
  /** Owner or member of any workspace, or Super Admin. */
  isStaff: boolean;
  roles: AccountRole[];
}

export function accountKindFrom(flags: {
  isStudent: boolean;
  isParent?: boolean;
  isTeacher: boolean;
  isAssistant: boolean;
  isPlatformAdmin?: boolean;
}): AccountKind {
  const roles: AccountRole[] = [];
  if (flags.isStudent) roles.push('STUDENT');
  if (flags.isParent) roles.push('PARENT');
  if (flags.isTeacher) roles.push('TEACHER');
  if (flags.isAssistant) roles.push('ASSISTANT');
  if (flags.isPlatformAdmin) roles.push('PLATFORM_ADMIN');
  return {
    isStaff: flags.isTeacher || flags.isAssistant || Boolean(flags.isPlatformAdmin),
    roles,
  };
}

/** Staff accounts have no device cap (section 10.2); students have 4. */
export function deviceLimitFor(kind: Pick<AccountKind, 'isStaff'>): number | null {
  return kind.isStaff ? null : STUDENT_DEVICE_LIMIT;
}

/** Sliding session lifetime in seconds: 14 days for staff, 60 days for students. */
export function sessionLifetimeFor(kind: Pick<AccountKind, 'isStaff'>): number {
  return (kind.isStaff ? STAFF_SESSION_DAYS : STUDENT_SESSION_DAYS) * DAY_SECONDS;
}
