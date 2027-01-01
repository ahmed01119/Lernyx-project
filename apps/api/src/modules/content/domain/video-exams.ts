import type { LessonKind } from '@edu/shared';

// Exams placed after a video of a lesson (M3.4b, D88), as pure rules.

interface Item {
  id: string;
  kind: LessonKind;
  unitId: string;
}

/**
 * The lesson an exam may follow a video of: the nearest lesson before it in its unit with only
 * other kinds of items between them. Null when there is none (the exam opens the unit, or follows nothing).
 */
export function lessonBefore<T extends Item>(outline: T[], examId: string): T | null {
  const at = outline.findIndex((i) => i.id === examId);
  for (let i = at - 1; i >= 0; i--) {
    if (outline[i].unitId !== outline[at].unitId) return null;
    if (outline[i].kind === 'LESSON') return outline[i];
  }
  return null;
}

/**
 * The ties that hold: exam → the lesson and video it follows. A tie to a video no longer in the
 * lesson before the exam (moved, or the video removed) is ignored, and the exam follows the lesson.
 */
export function videoTies(
  outline: Item[],
  afterOf: Map<string, string | null>,
  videosOf: Map<string, string[]>,
): Map<string, { lessonId: string; videoId: string }> {
  const ties = new Map<string, { lessonId: string; videoId: string }>();
  for (const item of outline) {
    const videoId = item.kind === 'EXAM' ? afterOf.get(item.id) : null;
    if (!videoId) continue;
    const lesson = lessonBefore(outline, item.id);
    if (lesson && (videosOf.get(lesson.id) ?? []).includes(videoId)) {
      ties.set(item.id, { lessonId: lesson.id, videoId });
    }
  }
  return ties;
}
