import { isStudent, type LivePerson, orderPeople } from './live-people';

const person = (id: string, over: Partial<LivePerson> = {}): LivePerson => ({
  id,
  name: id,
  host: false,
  me: false,
  hand: false,
  speaker: false,
  mic: false,
  talking: false,
  ...over,
});

describe('people in a live class', () => {
  it('puts the teacher first, then raised hands, then speakers', () => {
    const people = [
      person('d'),
      person('c'),
      person('speaker', { speaker: true }),
      person('hand', { hand: true }),
      person('teacher', { host: true }),
    ];
    expect(orderPeople(people).map((p) => p.id)).toEqual(['teacher', 'hand', 'speaker', 'c', 'd']);
  });

  it('tells students from the team listening in', () => {
    expect(isStudent(person('a'))).toBe(true);
    expect(isStudent(person('a:preview'))).toBe(false);
    expect(isStudent(person('t', { host: true }))).toBe(false);
  });
});
