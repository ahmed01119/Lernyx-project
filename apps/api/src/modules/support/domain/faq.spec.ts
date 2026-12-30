import { type DraftGroup, hidePeople, readDrafts, trimTalk } from './faq.js';

describe('hidePeople', () => {
  it('takes out names, also typed another way or joined to a letter', () => {
    const names = ['أحمد فتحى', 'Sara Adel'];
    expect(hidePeople('يا احمد، قل لأحمد وفتحي', names)).toBe('يا [name]، قل ل[name] و[name]');
    expect(hidePeople('Thanks SARA.', names)).toBe('Thanks [name].');
    expect(hidePeople('علي وضع الكتاب على الطاولة', ['علي حسن'])).toBe(
      '[name] وضع الكتاب على الطاولة',
    );
    // Not inside another word.
    expect(hidePeople('الأحمدية', names)).toBe('الأحمدية');
  });

  it('takes out ways to reach people', () => {
    expect(hidePeople('واتساب 010 1234 5678 أو ٠١٠١٢٣٤٥٦٧٨', [])).toBe(
      'واتساب [contact] أو [contact]',
    );
    expect(hidePeople('+20 101 234 5678, a.b@mail.com, https://x.y/z @sara_1', [])).toBe(
      '[contact], [contact], [contact] [contact]',
    );
  });

  it('leaves the numbers of a lesson', () => {
    const text = 'c = 300000000 m/s, 0.000000001 m, 25 m, 1.6 × 10-19';
    expect(hidePeople(text, [])).toBe(text);
  });
});

describe('trimTalk', () => {
  it('keeps the start of a long conversation', () => {
    const kept = trimTalk([
      { fromTeam: false, body: 'a'.repeat(2000) },
      { fromTeam: true, body: 'b'.repeat(2000) },
      { fromTeam: false, body: 'c' },
    ]);
    expect(kept.map((m) => m.body.length)).toEqual([2000, 1000]);
  });
});

describe('readDrafts', () => {
  const lesson = (n: number, lessonId = 'l1', courseId = 'c1') => ({
    id: `t${n}`,
    about: { kind: 'LESSON' as const, courseId, lessonId },
  });
  const exam = (n: number, lessonId = 'e1') => ({
    id: `t${n}`,
    about: { kind: 'QUESTION' as const, courseId: 'c1', lessonId },
  });
  const group = (requests: number[], more: Partial<DraftGroup> = {}): DraftGroup => ({
    requests,
    question: 'Why?',
    answer: 'Because.',
    gap: null,
    ...more,
  });

  it('puts a draft on its lesson, or on the course when it came from several', () => {
    const sent = [lesson(1), lesson(2), lesson(3), lesson(4, 'l2'), lesson(5), lesson(6)];
    const drafts = readDrafts([group([1, 2, 3]), group([4, 5, 6])], sent);
    expect(drafts.map((d) => [d.itemId, d.ticketIds])).toEqual([
      ['l1', ['t1', 't2', 't3']],
      [null, ['t4', 't5', 't6']],
    ]);
  });

  it('never spreads what was asked about an exam', () => {
    const sent = [lesson(1), exam(2), exam(3), exam(4), exam(5, 'e2')];
    expect(readDrafts([group([1, 2, 3, 4, 5])], sent)).toEqual([
      expect.objectContaining({ itemId: 'e1', ticketIds: ['t2', 't3', 't4'] }),
    ]);
  });

  it('keeps to one course, and uses a request once', () => {
    const sent = [lesson(1), lesson(2), lesson(3), lesson(4, 'x', 'c2')];
    const drafts = readDrafts([group([1, 2, 3, 4]), group([1, 2, 3])], sent);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].ticketIds).toEqual(['t1', 't2', 't3']);
  });

  it('drops numbers it never sent, and groups that are too small', () => {
    const sent = [lesson(1), lesson(2), lesson(3)];
    expect(readDrafts([group([1, 2, 2, 9, 0, -1])], sent)).toEqual([]);
  });

  it('leaves the answer empty where the team did not settle it', () => {
    const sent = [lesson(1), lesson(2), lesson(3)];
    expect(readDrafts([group([1, 2, 3], { gap: 'CONFLICT' })], sent)[0]).toMatchObject({
      answer: '',
      gap: 'CONFLICT',
    });
    expect(readDrafts([group([1, 2, 3], { answer: null })], sent)[0]).toMatchObject({
      answer: '',
      gap: 'UNSETTLED',
    });
  });
});
