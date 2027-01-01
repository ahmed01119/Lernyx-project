import { missedAt, type MissedCandidate } from './missed.js';

const day = (d: number) => new Date(Date.UTC(2027, 0, d));
const exam: MissedCandidate = {
  kind: 'EXAM',
  publishAt: day(1),
  releaseAt: null,
  closesAt: day(5),
  dueAt: null,
  extras: [],
  used: 0,
  sent: false,
  handedIn: false,
};
const missed = (change: Partial<MissedCandidate> = {}, since = day(1)) =>
  missedAt({ ...exam, ...change }, since, day(2), day(9));

describe('missedAt', () => {
  it('finds what ended in the week with nothing sent', () => {
    expect(missed()).toEqual(day(5));
    expect(missed({ kind: 'ASSIGNMENT', closesAt: null, dueAt: day(8) })).toEqual(day(8));
  });

  it('leaves out other weeks, and what was sent, begun or given again', () => {
    expect(missed({ closesAt: day(1) })).toBeNull();
    expect(missed({ closesAt: day(9) })).toBeNull();
    expect(missed({ closesAt: null })).toBeNull();
    expect(missed({ sent: true })).toBeNull();
    expect(missed({ handedIn: true })).toBeNull();
    expect(missed({ used: 1 })).toBeNull();
    expect(missed({ extras: [{}] })).toBeNull();
  });

  it('leaves out what the child could not take: not out yet, or the course came later', () => {
    expect(missed({ releaseAt: day(6) })).toBeNull();
    expect(missed({}, day(6))).toBeNull();
  });
});
