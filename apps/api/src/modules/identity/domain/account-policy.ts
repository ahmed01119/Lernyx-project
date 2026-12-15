// Account rules that depend on the kind of user (D19, D51 AU4, D63).

export const STUDENT_DEVICE_LIMIT = 4;

const DAY_SECONDS = 24 * 60 * 60;
export const STUDENT_SESSION_DAYS = 60;
export const STAFF_SESSION_DAYS = 14;

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

/** What the platform knows about the user's roles when signing in. */
export interface AccountKind {
  /** Member of any workspace, or Super Admin. Workspace membership arrives in M0.4. */
  isStaff: boolean;
}

/** Staff accounts have no device cap (section 10.2); students have 4. */
export function deviceLimitFor(kind: AccountKind): number | null {
  return kind.isStaff ? null : STUDENT_DEVICE_LIMIT;
}

/** Sliding session lifetime in seconds: 14 days for staff, 60 days for students. */
export function sessionLifetimeFor(kind: AccountKind): number {
  return (kind.isStaff ? STAFF_SESSION_DAYS : STUDENT_SESSION_DAYS) * DAY_SECONDS;
}
