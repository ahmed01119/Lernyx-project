import type { IconName } from '../../shared/ui/icon';

export type FeatureAudience = 'all' | 'student' | 'teacher';

/**
 * The look of a main feature's own section on the landing page. Each main feature gets a look
 * of its own; a new main feature adds a new look here and in the landing page.
 */
export type SpotlightLook =
  'player' | 'page' | 'roster' | 'shelf' | 'card' | 'slip' | 'leaf' | 'stars' | 'skins' | 'sheet';

/** A feature that is live on the platform and announced on the landing page (D75). */
export interface ShippedFeature {
  /** Key under `landing.items` in the translation files (title and body). */
  key: string;
  icon: IconName;
  audience: FeatureAudience;
  /** Release date, YYYY-MM-DD. The card shows "New" for NEW_FOR_DAYS after it. */
  shippedOn: string;
  /** Milestone that shipped it, for tracing (docs/requirements.md, section 15). */
  milestone: string;
  /**
   * A main feature: shown in a section of its own with this look and three points
   * (`landing.items.<key>.points.1..3`). Others share the sliding row.
   */
  spotlight?: SpotlightLook;
}

export const NEW_FOR_DAYS = 30;

/**
 * Features live on the platform, one entry each. Rule (D75): the step that ships a feature adds
 * its entry here, with its AR/EN copy, in the same change; nothing is listed before it works.
 */
export const SHIPPED_FEATURES: readonly ShippedFeature[] = [
  { key: 'accounts', icon: 'phone', audience: 'all', shippedOn: '2026-12-07', milestone: 'M0.3' },
  {
    key: 'workspace',
    icon: 'book',
    audience: 'teacher',
    shippedOn: '2026-12-15',
    milestone: 'M0.4',
  },
  { key: 'devices', icon: 'monitor', audience: 'all', shippedOn: '2026-12-17', milestone: 'M0.6' },
  {
    key: 'interface',
    icon: 'language',
    audience: 'all',
    shippedOn: '2026-12-17',
    milestone: 'M0.6',
  },
  {
    key: 'courses',
    icon: 'layers',
    audience: 'teacher',
    shippedOn: '2026-12-17',
    milestone: 'M1.1',
  },
  { key: 'media', icon: 'film', audience: 'teacher', shippedOn: '2026-12-17', milestone: 'M1.2' },
  {
    key: 'publishing',
    icon: 'calendar',
    audience: 'teacher',
    shippedOn: '2026-12-18',
    milestone: 'M1.3',
  },
  {
    key: 'publicPage',
    icon: 'globe',
    audience: 'teacher',
    shippedOn: '2026-12-18',
    milestone: 'M1.4',
    spotlight: 'page',
  },
  {
    key: 'watching',
    icon: 'play',
    audience: 'student',
    shippedOn: '2026-12-18',
    milestone: 'M1.5',
    spotlight: 'player',
  },
  {
    key: 'watermark',
    icon: 'shield',
    audience: 'teacher',
    shippedOn: '2026-12-18',
    milestone: 'M1.5',
  },
  {
    key: 'books',
    icon: 'book',
    audience: 'teacher',
    shippedOn: '2026-12-19',
    milestone: 'M1.6',
    spotlight: 'shelf',
  },
  {
    key: 'students',
    icon: 'users',
    audience: 'teacher',
    shippedOn: '2026-12-19',
    milestone: 'M2.1',
    spotlight: 'roster',
  },
  {
    key: 'codes',
    icon: 'ticket',
    audience: 'student',
    shippedOn: '2026-12-21',
    milestone: 'M2.2',
    spotlight: 'card',
  },
  {
    key: 'transfers',
    icon: 'receipt',
    audience: 'all',
    shippedOn: '2026-12-21',
    milestone: 'M2.3',
    spotlight: 'slip',
  },
  {
    key: 'ratings',
    icon: 'star',
    audience: 'all',
    shippedOn: '2026-12-21',
    milestone: 'M2.4',
    spotlight: 'stars',
  },
  {
    key: 'singleStream',
    icon: 'monitor',
    audience: 'teacher',
    shippedOn: '2026-12-21',
    milestone: 'M2.4',
  },
  {
    key: 'reader',
    icon: 'book',
    audience: 'student',
    shippedOn: '2026-12-21',
    milestone: 'M2.4',
    spotlight: 'leaf',
  },
  {
    key: 'library',
    icon: 'layers',
    audience: 'student',
    shippedOn: '2026-12-21',
    milestone: 'M2.4',
  },
  {
    key: 'ownPlatform',
    icon: 'globe',
    audience: 'teacher',
    shippedOn: '2026-12-22',
    milestone: 'M2.5',
    spotlight: 'skins',
  },
  {
    key: 'exams',
    icon: 'exam',
    audience: 'all',
    shippedOn: '2026-12-22',
    milestone: 'M3.2',
    spotlight: 'sheet',
  },
  {
    key: 'questionDrafts',
    icon: 'homework',
    audience: 'teacher',
    shippedOn: '2026-12-31',
    milestone: 'M10.3',
  },
  {
    key: 'replyDrafts',
    icon: 'chat',
    audience: 'teacher',
    shippedOn: '2026-12-31',
    milestone: 'M10.3',
  },
  {
    key: 'studentLevel',
    icon: 'chart',
    audience: 'teacher',
    shippedOn: '2026-12-30',
    milestone: 'M10.2',
  },
  {
    key: 'commonQuestions',
    icon: 'chat',
    audience: 'all',
    shippedOn: '2026-12-30',
    milestone: 'M10.1',
  },
  {
    key: 'explore',
    icon: 'search',
    audience: 'all',
    shippedOn: '2026-12-30',
    milestone: 'M9.3',
  },
  {
    key: 'editions',
    icon: 'book',
    audience: 'teacher',
    shippedOn: '2026-12-30',
    milestone: 'M9.2',
  },
  {
    key: 'questionBank',
    icon: 'homework',
    audience: 'teacher',
    shippedOn: '2026-12-30',
    milestone: 'M9.1',
  },
  {
    key: 'grading',
    icon: 'pencil',
    audience: 'teacher',
    shippedOn: '2026-12-22',
    milestone: 'M3.3',
  },
  {
    key: 'results',
    icon: 'chart',
    audience: 'all',
    shippedOn: '2026-12-22',
    milestone: 'M3.3',
  },
  {
    key: 'courseOrder',
    icon: 'layers',
    audience: 'all',
    shippedOn: '2026-12-22',
    milestone: 'M3.4',
  },
  {
    key: 'assignments',
    icon: 'homework',
    audience: 'all',
    shippedOn: '2026-12-23',
    milestone: 'M3.5',
  },
  {
    key: 'questionAssignments',
    icon: 'homework',
    audience: 'all',
    shippedOn: '2026-12-23',
    milestone: 'M3.5b',
  },
  {
    key: 'answersOnRequest',
    icon: 'eye',
    audience: 'student',
    shippedOn: '2026-12-23',
    milestone: 'M3.5b',
  },
  { key: 'team', icon: 'users', audience: 'teacher', shippedOn: '2026-12-23', milestone: 'M4.1' },
  {
    key: 'notifications',
    icon: 'bell',
    audience: 'all',
    shippedOn: '2026-12-24',
    milestone: 'M4.2',
  },
  { key: 'help', icon: 'chat', audience: 'all', shippedOn: '2026-12-25', milestone: 'M4.3a' },
  {
    key: 'helpTeam',
    icon: 'users',
    audience: 'teacher',
    shippedOn: '2026-12-26',
    milestone: 'M4.3b',
  },
  {
    key: 'savedReplies',
    icon: 'bolt',
    audience: 'teacher',
    shippedOn: '2026-12-26',
    milestone: 'M4.3b',
  },
  {
    key: 'followup',
    icon: 'phone',
    audience: 'teacher',
    shippedOn: '2026-12-26',
    milestone: 'M4.4a',
  },
  {
    key: 'studentPage',
    icon: 'user',
    audience: 'teacher',
    shippedOn: '2026-12-27',
    milestone: 'M4.4b',
  },
  {
    key: 'reports',
    icon: 'chart',
    audience: 'teacher',
    shippedOn: '2026-12-27',
    milestone: 'M4.5a',
  },
  {
    key: 'workToday',
    icon: 'home',
    audience: 'teacher',
    shippedOn: '2026-12-27',
    milestone: 'M4.5b-1',
  },
  {
    key: 'comingUp',
    icon: 'calendar',
    audience: 'student',
    shippedOn: '2026-12-27',
    milestone: 'M4.5b-2',
  },
  {
    key: 'centers',
    icon: 'building',
    audience: 'teacher',
    shippedOn: '2026-12-28',
    milestone: 'M5.1',
  },
  {
    key: 'centerTeachers',
    icon: 'users',
    audience: 'teacher',
    shippedOn: '2026-12-28',
    milestone: 'M5.2',
  },
  {
    key: 'centerGroups',
    icon: 'calendar',
    audience: 'teacher',
    shippedOn: '2026-12-28',
    milestone: 'M5.3',
  },
  {
    key: 'centerPage',
    icon: 'building',
    audience: 'teacher',
    shippedOn: '2026-12-28',
    milestone: 'M5.4',
  },
  {
    key: 'centerPlatform',
    icon: 'globe',
    audience: 'teacher',
    shippedOn: '2026-12-28',
    milestone: 'M5.4',
  },
  {
    key: 'teacherDirectory',
    icon: 'users',
    audience: 'student',
    shippedOn: '2026-12-29',
    milestone: 'M5.4',
  },
  {
    key: 'groupEnrollment',
    icon: 'users',
    audience: 'teacher',
    shippedOn: '2026-12-29',
    milestone: 'M5.5',
  },
  {
    key: 'groupWaitlist',
    icon: 'clock',
    audience: 'teacher',
    shippedOn: '2026-12-29',
    milestone: 'M5.5',
  },
  {
    key: 'groupTransfers',
    icon: 'arrow-back',
    audience: 'teacher',
    shippedOn: '2026-12-29',
    milestone: 'M5.5',
  },
  {
    key: 'groupBooking',
    icon: 'inbox',
    audience: 'student',
    shippedOn: '2026-12-29',
    milestone: 'M5.5',
  },
  {
    key: 'groupAttendance',
    icon: 'ticket',
    audience: 'teacher',
    shippedOn: '2027-01-02',
    milestone: 'M5.6',
  },
  {
    key: 'attendanceDoor',
    icon: 'camera',
    audience: 'teacher',
    shippedOn: '2027-01-02',
    milestone: 'M5.6',
  },
  {
    key: 'absenceNotices',
    icon: 'bell',
    audience: 'all',
    shippedOn: '2027-01-02',
    milestone: 'M5.6',
  },
  {
    key: 'sessionChanges',
    icon: 'calendar',
    audience: 'all',
    shippedOn: '2027-01-02',
    milestone: 'M5.7',
  },
  { key: 'parents', icon: 'users', audience: 'all', shippedOn: '2026-12-30', milestone: 'M6.1' },
  {
    key: 'parentsWeek',
    icon: 'calendar',
    audience: 'all',
    shippedOn: '2026-12-30',
    milestone: 'M6.2',
  },
  {
    key: 'complaints',
    icon: 'flag',
    audience: 'all',
    shippedOn: '2026-12-30',
    milestone: 'M6.4',
  },
  {
    key: 'coupons',
    icon: 'percent',
    audience: 'all',
    shippedOn: '2026-12-30',
    milestone: 'M8.1',
  },
  {
    key: 'bundles',
    icon: 'archive',
    audience: 'all',
    shippedOn: '2026-12-30',
    milestone: 'M8.2',
  },
  {
    key: 'installments',
    icon: 'wallet',
    audience: 'all',
    shippedOn: '2026-12-30',
    milestone: 'M8.3',
  },
  { key: 'gifts', icon: 'gift', audience: 'all', shippedOn: '2026-12-30', milestone: 'M8.4' },
  {
    key: 'referrals',
    icon: 'users',
    audience: 'all',
    shippedOn: '2026-12-30',
    milestone: 'M8.5',
  },
];

/** Number of points each main feature shows (`landing.items.<key>.points.N`). */
export const SPOTLIGHT_POINTS = [1, 2, 3] as const;

/** Newest first; `isNew` when released within NEW_FOR_DAYS of `today`. */
export function announcedFeatures(today: Date): (ShippedFeature & { isNew: boolean })[] {
  const day = 86_400_000;
  return [...SHIPPED_FEATURES]
    .sort((a, b) => b.shippedOn.localeCompare(a.shippedOn))
    .map((f) => ({
      ...f,
      isNew: (today.getTime() - Date.parse(f.shippedOn)) / day <= NEW_FOR_DAYS,
    }));
}
