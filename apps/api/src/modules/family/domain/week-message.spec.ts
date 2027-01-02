import type { ChildWeek } from '@edu/shared';
import { weekMessage } from './week-message.js';

const teacher = { slug: 't', name: 'T' };
const mark = (over: Partial<ChildWeek['marks'][number]>): ChildWeek['marks'][number] => ({
  examId: 'e',
  kind: 'EXAM',
  title: 'Motion quiz',
  course: { id: 'c', title: 'Physics' },
  best: 8,
  maxScore: 10,
  attempts: 1,
  pendingEssays: 0,
  passed: null,
  lastSubmittedAt: '2026-12-22T10:00:00.000Z',
  late: false,
  hiddenUntil: null,
  teacher,
  ...over,
});
const missed = (title: string): ChildWeek['missed'][number] => ({
  id: title,
  kind: 'EXAM',
  title,
  course: { id: 'c', title: 'Physics' },
  teacher,
  at: '2026-12-22T10:00:00.000Z',
});

describe('weekMessage', () => {
  it('adds up the teachers and lists marks and missed work', () => {
    const week = {
      teachers: [
        { ...teacher, watchedMinutes: 45, lessonsFinished: 1 },
        { ...teacher, watchedMinutes: 30, lessonsFinished: 2 },
      ],
      marks: [mark({}), mark({ title: 'Essay', pendingEssays: 1 }), mark({ best: null })],
      missed: ['A', 'B', 'C', 'D', 'E'].map(missed),
      attendance: [],
    };
    expect(weekMessage('Youssef', '2026-12-26', week, 'en')).toEqual([
      'Youssef',
      '26 December to 1 January',
      '75',
      '3',
      'Motion quiz (8 of 10), Essay (not marked yet), Motion quiz (not marked yet)',
      'A, B, C, and 2 more',
      'None',
    ]);
  });

  it('says so when nothing happened, in Arabic with Western digits', () => {
    const quiet = { teachers: [], marks: [], missed: [], attendance: [] };
    expect(weekMessage('يوسف', '2026-12-19', quiet, 'ar')).toEqual([
      'يوسف',
      'من 19 ديسمبر إلى 25 ديسمبر',
      '0',
      '0',
      'لا يوجد',
      'لا يوجد',
      'لا يوجد',
    ]);
  });

  it('keeps every value to one line, as Meta requires', () => {
    const week = {
      teachers: [],
      marks: [],
      missed: [missed(`One\n\ttwo     ${'x'.repeat(60)}`)],
      attendance: [],
    };
    const value = weekMessage('A', '2026-12-19', week, 'en')[5];
    expect(value).toMatch(/^One two x+…$/);
    expect(value).toHaveLength(40);
  });

  it('counts the center sessions of the week and names the absences by day', () => {
    const group = (name: string, marks: ChildWeek['attendance'][number]['marks']) => ({
      center: { slug: 'c', name: 'Center' },
      group: { id: name, name },
      rate: {
        came: marks.filter((m) => m.status === 'PRESENT' || m.status === 'LATE').length,
        counted: marks.filter((m) => m.status !== 'EXCUSED').length,
      },
      marks,
    });
    const week = {
      teachers: [],
      marks: [],
      missed: [],
      attendance: [
        // Tuesday 29 and Saturday 26 December 2026, 5 PM in Cairo.
        group('Physics', [
          { startsAt: '2026-12-29T15:00:00.000Z', status: 'ABSENT' as const },
          { startsAt: '2026-12-26T15:00:00.000Z', status: 'LATE' as const },
        ]),
        group('Chemistry', [
          { startsAt: '2026-12-27T15:00:00.000Z', status: 'PRESENT' as const },
          { startsAt: '2026-12-28T15:00:00.000Z', status: 'EXCUSED' as const },
        ]),
      ],
    };
    expect(weekMessage('A', '2026-12-26', week, 'en')[6]).toBe(
      'came to 2 of 3, absent: Physics (Tuesday)',
    );
    expect(weekMessage('A', '2026-12-26', week, 'ar')[6]).toBe(
      'حضر 2 من 3، غاب: Physics (الثلاثاء)',
    );
  });
});
