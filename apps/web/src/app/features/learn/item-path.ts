import type { LessonKind } from '@edu/shared';
import type { IconName } from '../../shared/ui/icon';

/**
 * The address part of an outline item's page: a lesson, an exam (M3.2), an assignment (M3.5) or a
 * live class (M7.1).
 */
export function itemSegment(kind: LessonKind): string {
  return { LESSON: 'l', EXAM: 'e', ASSIGNMENT: 'h', LIVE: 'live' }[kind];
}

/** The icon of an outline item. */
export function itemIcon(kind: LessonKind): IconName {
  return ({ LESSON: 'play', EXAM: 'exam', ASSIGNMENT: 'homework', LIVE: 'live' } as const)[kind];
}
