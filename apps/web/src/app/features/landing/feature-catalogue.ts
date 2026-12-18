import type { IconName } from '../../shared/ui/icon';

export type FeatureAudience = 'all' | 'student' | 'teacher';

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
  },
  {
    key: 'watching',
    icon: 'play',
    audience: 'student',
    shippedOn: '2026-12-18',
    milestone: 'M1.5',
  },
  {
    key: 'watermark',
    icon: 'shield',
    audience: 'teacher',
    shippedOn: '2026-12-18',
    milestone: 'M1.5',
  },
  { key: 'books', icon: 'book', audience: 'teacher', shippedOn: '2026-12-19', milestone: 'M1.6' },
];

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
