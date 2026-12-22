import type { QuestionKind } from '@edu/shared';

// Pure rules for taking an exam (M3.2), kept free of the database.

export interface GradedQuestion {
  kind: QuestionKind;
  points: number;
  /** The right choices of a choice question. */
  rightOptionIds: string[];
  /** The right answer of a true or false question. */
  answer: boolean | null;
}

export interface GivenAnswer {
  optionIds: string[];
  answer: boolean | null;
  text: string;
}

/**
 * Marks one answer: all the question's points or none (several right choices must all be picked,
 * and nothing else). A written answer waits for the teacher (null), unless it is empty (0).
 */
export function mark(question: GradedQuestion, given: GivenAnswer | undefined): number | null {
  if (question.kind === 'ESSAY') return given?.text.trim() ? null : 0;
  if (!given) return 0;
  if (question.kind === 'TRUE_FALSE') {
    return given.answer !== null && given.answer === question.answer ? question.points : 0;
  }
  const right = new Set(question.rightOptionIds);
  const picked = new Set(given.optionIds);
  const exact = picked.size === right.size && [...picked].every((id) => right.has(id));
  return exact && picked.size > 0 ? question.points : 0;
}

/** A shuffled copy (Fisher–Yates) when `shuffle`, else the same order. */
export function arrange<T>(items: T[], shuffle: boolean, random: () => number = Math.random): T[] {
  const copy = [...items];
  if (!shuffle) return copy;
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * When an attempt's time runs out: its duration from the start, or the exam's closing time if
 * that comes first. Null when there is neither.
 */
export function deadlineOf(
  startedAt: Date,
  durationMinutes: number | null,
  closesAt: Date | null,
): Date | null {
  const byDuration = durationMinutes
    ? new Date(startedAt.getTime() + durationMinutes * 60_000)
    : null;
  if (byDuration && closesAt) return byDuration < closesAt ? byDuration : closesAt;
  return byDuration ?? closesAt;
}

export type WindowState = 'NOT_OPEN' | 'OPEN' | 'CLOSED';

export function windowState(
  exam: { opensAt: Date | null; closesAt: Date | null },
  now: Date,
): WindowState {
  if (exam.opensAt && now < exam.opensAt) return 'NOT_OPEN';
  if (exam.closesAt && now >= exam.closesAt) return 'CLOSED';
  return 'OPEN';
}

/** Whether a finished attempt's right answers may be shown now. */
export function isRevealed(
  exam: { reveal: 'AFTER_CLOSE' | 'AFTER_SUBMIT' | 'NEVER'; closesAt: Date | null },
  now: Date,
): boolean {
  if (exam.reveal === 'AFTER_SUBMIT') return true;
  if (exam.reveal === 'AFTER_CLOSE') return !!exam.closesAt && now >= exam.closesAt;
  return false;
}
