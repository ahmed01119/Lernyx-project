import { describe, expect, it } from 'vitest';
import {
  arrange,
  assignmentDeadline,
  assignmentRevealed,
  canChangeAnswers,
  deadlineOf,
  isRevealed,
  mark,
  windowState,
  withExtraAttempts,
} from './grading.js';

const answer = (optionIds: string[] = [], tf: boolean | null = null, text = '') => ({
  optionIds,
  answer: tf,
  text,
});

describe('marking', () => {
  const single = { kind: 'SINGLE' as const, points: 2, rightOptionIds: ['a'], answer: null };
  const multiple = {
    kind: 'MULTIPLE' as const,
    points: 3,
    rightOptionIds: ['a', 'b'],
    answer: null,
  };

  it('gives a choice question all its points or none', () => {
    expect(mark(single, answer(['a']))).toBe(2);
    expect(mark(single, answer(['b']))).toBe(0);
    expect(mark(single, undefined)).toBe(0);
    expect(mark(multiple, answer(['b', 'a']))).toBe(3);
    expect(mark(multiple, answer(['a']))).toBe(0);
    expect(mark(multiple, answer(['a', 'b', 'c']))).toBe(0);
  });

  it('marks true or false, and leaves a written answer to the teacher', () => {
    const tf = { kind: 'TRUE_FALSE' as const, points: 1, rightOptionIds: [], answer: false };
    expect(mark(tf, answer([], false))).toBe(1);
    expect(mark(tf, answer([], true))).toBe(0);
    expect(mark(tf, answer([], null))).toBe(0);
    const essay = { kind: 'ESSAY' as const, points: 5, rightOptionIds: [], answer: null };
    expect(mark(essay, answer([], null, 'Inertia is...'))).toBeNull();
    expect(mark(essay, answer([], null, '   '))).toBe(0);
    expect(mark(essay, undefined)).toBe(0);
  });
});

describe('time and order', () => {
  const start = new Date('2027-01-10T10:00:00Z');

  it('ends at the duration or the closing time, whichever comes first', () => {
    expect(deadlineOf(start, 30, null)).toEqual(new Date('2027-01-10T10:30:00Z'));
    expect(deadlineOf(start, 30, new Date('2027-01-10T10:10:00Z'))).toEqual(
      new Date('2027-01-10T10:10:00Z'),
    );
    expect(deadlineOf(start, null, null)).toBeNull();
  });

  it('opens and closes on time, and reveals as the teacher chose', () => {
    const exam = { opensAt: start, closesAt: new Date('2027-01-10T12:00:00Z') };
    expect(windowState(exam, new Date('2027-01-10T09:59:00Z'))).toBe('NOT_OPEN');
    expect(windowState(exam, new Date('2027-01-10T11:00:00Z'))).toBe('OPEN');
    expect(windowState(exam, new Date('2027-01-10T12:00:00Z'))).toBe('CLOSED');
    expect(isRevealed({ reveal: 'AFTER_CLOSE', closesAt: null }, start, true)).toBe(false);
    expect(isRevealed({ reveal: 'AFTER_CLOSE', closesAt: start }, start, false)).toBe(true);
    expect(isRevealed({ reveal: 'NEVER', closesAt: start }, start, true)).toBe(false);
  });

  it('shows right answers when the student asks, or once the exam closes (D90)', () => {
    const later = new Date('2027-01-10T12:00:00Z');
    expect(isRevealed({ reveal: 'ON_REQUEST', closesAt: null }, start, false)).toBe(false);
    expect(isRevealed({ reveal: 'ON_REQUEST', closesAt: null }, start, true)).toBe(true);
    expect(isRevealed({ reveal: 'ON_REQUEST', closesAt: later }, later, false)).toBe(true);
  });

  it('times a questions assignment by its due time (M3.5b)', () => {
    const due = new Date('2027-01-10T12:00:00Z');
    const before = new Date('2027-01-10T11:00:00Z');
    expect(assignmentRevealed(due, before)).toBe(false);
    expect(assignmentRevealed(due, due)).toBe(true);
    expect(assignmentRevealed(null, before)).toBe(true);
    expect(canChangeAnswers(due, before, false)).toBe(true);
    expect(canChangeAnswers(due, before, true)).toBe(false);
    expect(canChangeAnswers(due, due, false)).toBe(false);
    expect(canChangeAnswers(null, before, false)).toBe(false);
    expect(assignmentDeadline({ dueAt: due, acceptLate: true }, before, false)).toBeNull();
    expect(assignmentDeadline({ dueAt: due, acceptLate: true }, before, true)).toEqual(due);
    expect(assignmentDeadline({ dueAt: due, acceptLate: false }, before, false)).toEqual(due);
    expect(assignmentDeadline({ dueAt: due, acceptLate: true }, due, false)).toBeNull();
    expect(assignmentDeadline({ dueAt: null, acceptLate: false }, before, true)).toBeNull();
  });

  it('shuffles only when asked, keeping every item', () => {
    expect(arrange([1, 2, 3], false)).toEqual([1, 2, 3]);
    const shuffled = arrange([1, 2, 3, 4], true, () => 0);
    expect(shuffled).toEqual([2, 3, 4, 1]);
    expect([...shuffled].sort()).toEqual([1, 2, 3, 4]);
  });
});

describe('extra attempts', () => {
  const exam = {
    maxAttempts: 2,
    opensAt: null,
    closesAt: new Date('2026-05-10T10:00:00Z'),
  };

  it('leaves the exam as it is without extra attempts', () => {
    expect(withExtraAttempts(exam, [])).toBe(exam);
  });

  it('adds up the attempts and takes the latest own closing time', () => {
    const seen = withExtraAttempts(exam, [
      { attempts: 1, closesAt: new Date('2026-05-12T10:00:00Z') },
      { attempts: 2, closesAt: new Date('2026-05-15T10:00:00Z') },
      { attempts: 1, closesAt: null },
    ]);
    expect(seen.maxAttempts).toBe(6);
    expect(seen.closesAt).toEqual(new Date('2026-05-15T10:00:00Z'));
  });

  it('never closes an exam earlier, and never closes one that stays open', () => {
    const early = [{ attempts: 1, closesAt: new Date('2026-05-01T10:00:00Z') }];
    expect(withExtraAttempts(exam, early).closesAt).toEqual(exam.closesAt);
    expect(withExtraAttempts({ ...exam, closesAt: null }, early).closesAt).toBeNull();
  });
});
