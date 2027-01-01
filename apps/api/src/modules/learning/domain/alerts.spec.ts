import { describe, expect, it } from 'vitest';
import { findCases, planAlerts, withDefaults, type AlertCase, type HeldState } from './alerts.js';

const DAY = 86_400_000;
const now = new Date('2026-12-26T05:00:00Z');

function held(over: Partial<HeldState> = {}): HeldState {
  return {
    studentUserId: 's1',
    courseId: 'c1',
    courseTitle: 'Physics',
    since: new Date(now.getTime() - 60 * DAY),
    endsOn: null,
    lastAt: new Date(now.getTime() - DAY),
    remaining: 2,
    behind: 0,
    ...over,
  };
}

describe('follow-up rules', () => {
  it('fills in the defaults and keeps the teacher’s numbers', () => {
    const rules = withDefaults([{ rule: 'INACTIVE', enabled: true, value: 10 }]);
    expect(rules.map((r) => [r.rule, r.enabled, r.value])).toEqual([
      ['INACTIVE', true, 10],
      ['BEHIND', true, 3],
      ['MISSED_EXAM', true, null],
      ['LOW_SCORE', true, 50],
      ['ACCESS_ENDING', true, 5],
      ['HELP_WAITING', true, 24],
    ]);
  });

  it('finds a student who stopped watching, never watched, or fell behind', () => {
    const rules = withDefaults([]);
    const cases = findCases(
      rules,
      [
        held({ lastAt: new Date(now.getTime() - 9 * DAY) }),
        held({ studentUserId: 's2', lastAt: null, since: new Date(now.getTime() - 8 * DAY) }),
        held({ studentUserId: 's3', behind: 4 }),
        // Nothing left to watch: not inactive.
        held({ studentUserId: 's4', lastAt: new Date(now.getTime() - 30 * DAY), remaining: 0 }),
      ],
      [],
      [],
      now,
    );
    expect(cases.map((c) => [c.studentUserId, c.rule, c.details])).toEqual([
      ['s1', 'INACTIVE', { days: 9 }],
      ['s2', 'INACTIVE', { days: 8, never: true }],
      ['s3', 'BEHIND', { count: 4 }],
    ]);
  });

  it('finds access ending within the days on Cairo’s calendar', () => {
    const cases = findCases(
      withDefaults([]),
      [held({ endsOn: '2026-12-31' }), held({ studentUserId: 's2', endsOn: '2027-01-05' })],
      [],
      [],
      now,
    );
    expect(cases.map((c) => [c.studentUserId, c.key, c.details])).toEqual([
      ['s1', 'ACCESS_ENDING:c1', { endsOn: '2026-12-31', days: 5 }],
    ]);
  });

  it('keeps rules that are off quiet', () => {
    const rules = withDefaults([
      { rule: 'INACTIVE', enabled: false, value: 7 },
      { rule: 'LOW_SCORE', enabled: false, value: 50 },
    ]);
    const cases = findCases(
      rules,
      [held({ lastAt: null })],
      [{ studentUserId: 's1', courseId: 'c1', itemId: 'e1', title: 'Exam' }],
      [{ studentUserId: 's1', courseId: 'c1', itemId: 'e2', title: 'Quiz', percent: 20 }],
      now,
    );
    expect(cases.map((c) => [c.key, c.courseTitle, c.details])).toEqual([
      ['MISSED_EXAM:e1', 'Physics', { title: 'Exam' }],
    ]);
  });
});

describe('planAlerts', () => {
  const found = (key: string, student = 's1'): AlertCase => ({
    studentUserId: student,
    rule: 'INACTIVE',
    key,
    courseId: 'c1',
    courseTitle: 'Physics',
    targetId: null,
    details: { days: 8 },
  });

  it('opens new cases, refreshes open ones and closes those whose cause went', () => {
    const plan = planAlerts(
      [found('A'), found('B'), found('B')],
      [
        { id: 'a1', studentUserId: 's1', key: 'A', open: true },
        { id: 'c1', studentUserId: 's1', key: 'C', open: true },
      ],
    );
    expect(plan.open.map((c) => c.key)).toEqual(['B']);
    expect(plan.refresh.map((r) => r.id)).toEqual(['a1']);
    expect(plan.resolve).toEqual(['c1']);
    expect(plan.gone).toEqual([]);
  });

  it('keeps a case a member closed while it lasts, and frees it once the cause went', () => {
    const kept = [{ id: 'x', studentUserId: 's1', key: 'A', open: false }];
    expect(planAlerts([found('A')], kept)).toEqual({
      open: [],
      refresh: [],
      resolve: [],
      gone: [],
    });
    expect(planAlerts([], kept).gone).toEqual(['x']);
    // The same case for another student is its own.
    expect(planAlerts([found('A', 's2')], kept).open).toHaveLength(1);
  });
});
