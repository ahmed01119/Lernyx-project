import type { LessonKind } from '@edu/shared';

/** The address part of an outline item's page: a lesson, an exam (M3.2) or an assignment (M3.5). */
export function itemSegment(kind: LessonKind): 'l' | 'e' | 'h' {
  return kind === 'EXAM' ? 'e' : kind === 'ASSIGNMENT' ? 'h' : 'l';
}
