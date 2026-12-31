/**
 * Version of the terms and the privacy policy: the day they last changed. Recorded with whoever
 * signs up, and shown on both pages. Change it with their words.
 */
export const POLICY_VERSION = '2027-01-01';

/** Devices a student may be signed in on (D19). */
export const STUDENT_DEVICES = 4;

/**
 * How long things are kept (SEC2, D125). The privacy policy says these numbers; the database holds
 * the first two itself (migration 0068), so changing them here is not enough.
 */
export const KEPT_FOR = {
  watchHistoryMonths: 12,
  activityLogYears: 3,
  paymentsYears: 5,
  /** Backups (M12.2): KEEP_DAYS in infra/backup/backup.sh. */
  backupDays: 30,
} as const;
