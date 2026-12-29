import { mayEscalate } from './complaint.js';

const day = (d: number) => new Date(Date.UTC(2027, 0, d));
const open = {
  status: 'NEW' as const,
  studentUserId: 'me',
  escalatedAt: null,
  closedAt: null,
  closedByUserId: null,
};
const mine = (d: number) => ({ fromTeam: false, createdAt: day(d) });
const team = (d: number) => ({ fromTeam: true, createdAt: day(d) });

describe('mayEscalate', () => {
  it('waits three days from the first unanswered message', () => {
    expect(mayEscalate(open, [mine(1)], day(3))).toBe(false);
    expect(mayEscalate(open, [mine(1)], day(4))).toBe(true);
    // Writing again does not start the wait over; an answer does.
    expect(mayEscalate(open, [mine(1), mine(4)], day(4))).toBe(true);
    expect(mayEscalate(open, [mine(1), team(2), mine(3)], day(5))).toBe(false);
    expect(mayEscalate({ ...open, status: 'ANSWERED' }, [mine(1), team(2)], day(9))).toBe(false);
  });

  it('takes one the team or the timer closed, for 30 days, but not one the sender closed', () => {
    const closed = { ...open, status: 'CLOSED' as const, closedAt: day(1) };
    expect(mayEscalate({ ...closed, closedByUserId: 'them' }, [], day(2))).toBe(true);
    expect(mayEscalate(closed, [], day(31))).toBe(true);
    expect(mayEscalate(closed, [], day(32))).toBe(false);
    expect(mayEscalate({ ...closed, closedByUserId: 'me' }, [], day(2))).toBe(false);
  });

  it('goes to Lernova once', () => {
    expect(mayEscalate({ ...open, escalatedAt: day(4) }, [mine(1)], day(9))).toBe(false);
  });
});
