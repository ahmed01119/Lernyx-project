import { type RawQuestion, usableDrafts } from './question-drafts.js';

const single = (body: string, right = 0): RawQuestion => ({
  body,
  options: ['A', 'B', 'C', 'D'].map((o, i) => ({ body: o, isCorrect: i === right })),
  answer: null,
  explanation: 'Because.',
});
const asked = { kind: 'SINGLE' as const, count: 3, points: 2 };

describe('usableDrafts', () => {
  it('gives the points asked for and no more questions than asked', () => {
    const all = usableDrafts(
      ['a', 'b', 'c', 'd'].map((b) => single(b)),
      asked,
      [],
    );
    expect(all.map((q) => q.body)).toEqual(['a', 'b', 'c']);
    expect(all[0]).toMatchObject({ kind: 'SINGLE', points: 2, answer: null });
  });

  it('drops what the bank would refuse, and what gives no reason', () => {
    const bad: RawQuestion[] = [
      {
        ...single('none right'),
        options: single('').options.map((o) => ({ ...o, isCorrect: false })),
      },
      {
        ...single('two right'),
        options: single('').options.map((o) => ({ ...o, isCorrect: true })),
      },
      { ...single('one choice'), options: [{ body: 'A', isCorrect: true }] },
      {
        ...single('same choices'),
        options: [
          { body: 'A', isCorrect: true },
          { body: ' A ', isCorrect: false },
        ],
      },
      { ...single('no reason'), explanation: ' ' },
      single(''),
    ];
    expect(usableDrafts(bad, { ...asked, count: 10 }, [])).toEqual([]);
  });

  it('drops a question the teacher has, however it is punctuated', () => {
    const raw = [single('ما وحدةُ القوة؟'), single('ما وحدة الكتلة؟'), single('ما وحدة الكتلة')];
    expect(usableDrafts(raw, asked, ['ما وحدة القوة ؟']).map((q) => q.body)).toEqual([
      'ما وحدة الكتلة؟',
    ]);
  });

  it('moves the right choice about, and keeps it right', () => {
    const [q] = usableDrafts([single('a')], asked, [], () => 0);
    expect(q.options.map((o) => o.body)).toEqual(['B', 'C', 'D', 'A']);
    expect(q.options.findIndex((o) => o.isCorrect)).toBe(3);
  });

  it('keeps choices that differ only by a sign or a point', () => {
    const q = {
      ...single('x?'),
      options: ['1.5', '15', '-15'].map((body, i) => ({ body, isCorrect: !i })),
    };
    expect(usableDrafts([q], asked, [])).toHaveLength(1);
  });

  it('takes only the answer a kind has', () => {
    const tf = { ...single('Speed is a vector.'), answer: false };
    expect(usableDrafts([tf], { ...asked, kind: 'TRUE_FALSE' }, [])[0]).toMatchObject({
      answer: false,
      options: [],
    });
    expect(usableDrafts([single('?')], { ...asked, kind: 'TRUE_FALSE' }, [])).toEqual([]);
    expect(usableDrafts([tf], { ...asked, kind: 'ESSAY' }, [])[0]).toMatchObject({
      answer: null,
      options: [],
    });
  });
});
