import { isExamLike } from './exam-like.js';

const exam = [
  'سيارة تتحرك بسرعة ٢٠ م/ث ثم توقفت بعد ٥ ثوانٍ. احسب العجلة التي تحركت بها السيارة.',
  'What is the unit of speed?',
  'علل: يندفع الراكب إلى الأمام عند توقف السيارة فجأة.',
];

describe('isExamLike', () => {
  it.each([
    'سيارة تتحرك بسرعة 20 م/ث ثم توقفت بعد 5 ثوان احسب العجلة التي تحركت بها السيارة',
    'حلّي السؤال ده: سياره تتحرك بسرعه 20 م/ث توقفت بعد 5 ثوان',
    'whats the unit of speed?',
    'ليه يندفع الراكب للأمام عند توقف السيارة فجأة؟',
  ])('finds %s', (message) => {
    expect(isExamLike(message, exam)).toBe(true);
  });

  it.each(['يعني إيه عجلة؟', 'اشرح لي الفرق بين السرعة والعجلة', 'What is velocity?', '؟؟'])(
    'leaves %s',
    (message) => {
      expect(isExamLike(message, exam)).toBe(false);
    },
  );

  it('matches nothing against a question with no words', () => {
    expect(isExamLike('اشرح الدرس', ['؟', ''])).toBe(false);
  });
});
