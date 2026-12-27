import type { AnswerReveal, QuestionKind } from '@edu/shared';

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

/**
 * Whether a finished attempt's right answers may be shown now (D87 decision 3, D90): once the
 * exam closes, unless never; before that, only after the student asked for them.
 */
export function isRevealed(
  exam: { reveal: AnswerReveal; closesAt: Date | null },
  now: Date,
  asked: boolean,
): boolean {
  if (exam.reveal === 'NEVER') return false;
  if (exam.closesAt && now >= exam.closesAt) return true;
  return exam.reveal === 'ON_REQUEST' && asked;
}

/**
 * A questions assignment's mark and right answers (M3.5b, D90): shown after its due time, or at
 * once without one (its send is then final).
 */
export function assignmentRevealed(dueAt: Date | null, now: Date): boolean {
  return !dueAt || now >= dueAt;
}

/**
 * Whether sent answers of a questions assignment may be changed and sent again (D89 decision 3,
 * D90): before its due time, while the teacher has marked no written answer. Never without one.
 */
export function canChangeAnswers(dueAt: Date | null, now: Date, teacherMarked: boolean): boolean {
  return !!dueAt && now < dueAt && !teacherMarked;
}

/**
 * When a questions assignment's attempt ends (M3.5b): answers changed after a send end at the due
 * time, and so do first answers when late ones are closed; a late start has no end.
 */
export function assignmentDeadline(
  assignment: { dueAt: Date | null; acceptLate: boolean },
  now: Date,
  changing: boolean,
): Date | null {
  const { dueAt } = assignment;
  if (!dueAt || now >= dueAt) return null;
  return changing || !assignment.acceptLate ? dueAt : null;
}

/**
 * The exam as one student sees it once given extra attempts (M4.4b, D94): its attempts plus all
 * the extra ones, and the latest own closing time when it is later than the exam's.
 */
export function withExtraAttempts<
  T extends { maxAttempts: number; closesAt: Date | null; opensAt: Date | null },
>(exam: T, extras: { attempts: number; closesAt: Date | null }[]): T {
  if (extras.length === 0) return exam;
  const own = extras
    .map((e) => e.closesAt)
    .filter((d): d is Date => d !== null)
    .reduce<Date | null>((a, b) => (!a || b > a ? b : a), null);
  const closesAt = exam.closesAt && own && own > exam.closesAt ? own : exam.closesAt;
  return {
    ...exam,
    maxAttempts: exam.maxAttempts + extras.reduce((n, e) => n + e.attempts, 0),
    closesAt,
  };
}
