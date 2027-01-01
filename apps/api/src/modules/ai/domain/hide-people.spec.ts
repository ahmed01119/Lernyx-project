import { hidePeople } from './hide-people.js';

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
