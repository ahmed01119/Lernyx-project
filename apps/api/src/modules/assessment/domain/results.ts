import { passState, RESULT_BANDS } from '@edu/shared';

// Pure sums for exam results (M3.3b). Only submitted attempts come in.

export interface FinishedAttempt {
  id: string;
  studentUserId: string;
  score: number;
  maxScore: number;
  pendingEssays: number;
  awayCount: number;
  submittedAt: Date;
  questionOrder: string[];
}

export interface StudentSummary {
  studentUserId: string;
  attempts: number;
  best: FinishedAttempt;
  lastSubmittedAt: Date;
  awayCount: number;
  passed: boolean | null;
}

/** Each student's best attempt (the later one on a tie), with counts over all their attempts. */
export function byStudent(
  attempts: FinishedAttempt[],
  passPercent: number | null,
): StudentSummary[] {
  const found = new Map<string, StudentSummary>();
  for (const a of attempts) {
    const seen = found.get(a.studentUserId);
    if (!seen) {
      found.set(a.studentUserId, {
        studentUserId: a.studentUserId,
        attempts: 1,
        best: a,
        lastSubmittedAt: a.submittedAt,
        awayCount: a.awayCount,
        passed: null,
      });
      continue;
    }
    seen.attempts++;
    seen.awayCount += a.awayCount;
    if (a.submittedAt > seen.lastSubmittedAt) seen.lastSubmittedAt = a.submittedAt;
    if (
      a.score > seen.best.score ||
      (a.score === seen.best.score && a.submittedAt > seen.best.submittedAt)
    ) {
      seen.best = a;
    }
  }
  const list = [...found.values()];
  for (const s of list) {
    s.passed = passState(s.best.score, s.best.maxScore, s.best.pendingEssays, passPercent);
  }
  return list.sort(
    (a, b) =>
      b.best.score - a.best.score || a.lastSubmittedAt.getTime() - b.lastSubmittedAt.getTime(),
  );
}

/** Students per tenth of the total, from their best marks. */
export function bands(students: StudentSummary[]): number[] {
  const counts = Array.from({ length: RESULT_BANDS }, () => 0);
  for (const s of students) {
    const share = s.best.maxScore ? s.best.score / s.best.maxScore : 0;
    counts[Math.min(RESULT_BANDS - 1, Math.floor(share * RESULT_BANDS))]++;
  }
  return counts;
}

export function overview(students: StudentSummary[]) {
  if (!students.length) return { average: null, highest: null, lowest: null };
  const scores = students.map((s) => s.best.score);
  const average = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
  return { average, highest: Math.max(...scores), lowest: Math.min(...scores) };
}

/**
 * How well each question went over all submitted attempts: marks earned out of marks possible.
 * A question left blank counts as 0; a written answer still waiting is not counted.
 */
export function questionShares(
  questions: { id: string; points: number }[],
  attempts: FinishedAttempt[],
  answers: { attemptId: string; questionId: string; earned: number | null }[],
): Map<string, { percent: number | null; counted: number }> {
  const byKey = new Map(answers.map((a) => [`${a.attemptId}:${a.questionId}`, a.earned]));
  const result = new Map<string, { percent: number | null; counted: number }>();
  for (const q of questions) {
    let earned = 0;
    let counted = 0;
    for (const a of attempts) {
      if (!a.questionOrder.includes(q.id)) continue;
      const key = `${a.id}:${q.id}`;
      const mark = byKey.has(key) ? byKey.get(key)! : 0;
      if (mark === null) continue;
      earned += mark;
      counted++;
    }
    result.set(q.id, {
      percent: counted ? Math.round((earned / (counted * q.points)) * 100) : null,
      counted,
    });
  }
  return result;
}
