import { describe, expect, it } from 'vitest';
import { arrivalStatus, countMarks, markWindow, rollState } from './attendance.js';

const session = {
  startsAt: new Date('2027-01-10T14:00:00Z'),
  endsAt: new Date('2027-01-10T16:00:00Z'),
};
const at = (iso: string) => new Date(iso);

describe('attendance times', () => {
  it('opens an hour before the start and is over at the end', () => {
    expect(rollState(session, at('2027-01-10T12:59:00Z'))).toBe('SOON');
    expect(rollState(session, at('2027-01-10T13:00:00Z'))).toBe('OPEN');
    expect(rollState(session, at('2027-01-10T15:59:00Z'))).toBe('OPEN');
    expect(rollState(session, at('2027-01-10T16:00:00Z'))).toBe('OVER');
  });

  it('lets a mark be made until a day after the end, later only with the right to edit', () => {
    expect(markWindow(session, at('2027-01-10T12:00:00Z'), true)).toBe('NOT_OPEN');
    expect(markWindow(session, at('2027-01-11T15:59:00Z'), false)).toBe('OK');
    expect(markWindow(session, at('2027-01-11T16:01:00Z'), false)).toBe('LOCKED');
    expect(markWindow(session, at('2027-01-20T10:00:00Z'), true)).toBe('OK');
  });

  it('counts as late after the first 15 minutes', () => {
    expect(arrivalStatus(session, at('2027-01-10T13:40:00Z'))).toBe('PRESENT');
    expect(arrivalStatus(session, at('2027-01-10T14:15:00Z'))).toBe('PRESENT');
    expect(arrivalStatus(session, at('2027-01-10T14:15:01Z'))).toBe('LATE');
  });

  it('counts each mark and those not marked', () => {
    expect(countMarks(['PRESENT', 'LATE', 'PRESENT', null, 'ABSENT'])).toEqual({
      PRESENT: 2,
      LATE: 1,
      ABSENT: 1,
      EXCUSED: 0,
      unmarked: 1,
    });
  });
});
