import { splitForPhone } from './phone-nav-split';

const names = (list: { name: string }[]) => list.map((i) => i.name);

describe('splitForPhone', () => {
  it('keeps the chosen sections in the bar, in the menu order', () => {
    const { bar, more } = splitForPhone([
      { name: 'home', phone: 1 },
      { name: 'courses', phone: 5 },
      { name: 'books' },
      { name: 'students', phone: 3 },
      { name: 'receipts', phone: 4 },
      { name: 'timetable', phone: 2 },
      { name: 'account' },
    ]);
    expect(names(bar)).toEqual(['home', 'students', 'receipts', 'timetable']);
    expect(names(more)).toEqual(['courses', 'books', 'account']);
  });

  it('fills the bar with the first of the others when few are chosen', () => {
    const { bar, more } = splitForPhone([
      { name: 'home', phone: 1 },
      { name: 'books' },
      { name: 'grading' },
      { name: 'codes' },
      { name: 'team' },
      { name: 'account' },
    ]);
    expect(names(bar)).toEqual(['home', 'books', 'grading', 'codes']);
    expect(names(more)).toEqual(['team', 'account']);
  });
});
