import { describe, expect, it } from 'vitest';
import { bands, byStudent, type FinishedAttempt, overview, questionShares } from './results.js';

const at = (n: number) => new Date(`2027-01-10T10:${String(n).padStart(2, '0')}:00Z`);
const attempt = (
  id: string,
  student: string,
  score: number,
  minute: number,
  extra: Partial<FinishedAttempt> = {},
): FinishedAttempt => ({
  id,
  studentUserId: student,
  score,
  maxScore: 10,
  pendingEssays: 0,
  awayCount: 0,
  submittedAt: at(minute),
  questionOrder: ['q1', 'q2'],
  ...extra,
});

describe('exam results', () => {
  it("keeps each student's best attempt and adds up the rest", () => {
    const students = byStudent(
      [
        attempt('a1', 's1', 4, 1, { awayCount: 2 }),
        attempt('a2', 's1', 8, 5, { awayCount: 1 }),
        attempt('a3', 's2', 6, 3, { pendingEssays: 1 }),
        attempt('a4', 's3', 2, 4),
      ],
      50,
    );
    expect(
      students.map((s) => [s.studentUserId, s.best.id, s.attempts, s.awayCount, s.passed]),
    ).toEqual([
      ['s1', 'a2', 2, 3, true],
      ['s2', 'a3', 1, 0, true],
      ['s3', 'a4', 1, 0, false],
    ]);
    expect(overview(students)).toEqual({ average: 5.3, highest: 8, lowest: 2 });
    expect(bands(students)).toEqual([0, 0, 1, 0, 0, 0, 1, 0, 1, 0]);
    expect(overview([])).toEqual({ average: null, highest: null, lowest: null });
  });

  it('puts full marks in the top band', () => {
    const [s] = byStudent([attempt('a1', 's1', 10, 1)], null);
    expect(bands([s])[9]).toBe(1);
    expect(s.passed).toBeNull();
  });

  it('shares of marks per question: blanks count as 0, waiting answers are left out', () => {
    const attempts = [attempt('a1', 's1', 0, 1), attempt('a2', 's2', 0, 2)];
    const shares = questionShares(
      [
        { id: 'q1', points: 2 },
        { id: 'q2', points: 4 },
      ],
      attempts,
      [
        { attemptId: 'a1', questionId: 'q1', earned: 2 },
        { attemptId: 'a1', questionId: 'q2', earned: null },
        { attemptId: 'a2', questionId: 'q2', earned: 1 },
      ],
    );
    expect(shares.get('q1')).toEqual({ percent: 50, counted: 2 });
    expect(shares.get('q2')).toEqual({ percent: 25, counted: 1 });
  });
});
