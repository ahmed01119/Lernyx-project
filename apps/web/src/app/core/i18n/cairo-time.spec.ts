import { cairoLocalToIso, isoToCairoLocal } from './cairo-time';

describe('Cairo time', () => {
  it('reads a wall time in winter (UTC+2) and in summer time (UTC+3)', () => {
    expect(cairoLocalToIso('2027-01-14T19:00')).toBe('2027-01-14T17:00:00.000Z');
    expect(cairoLocalToIso('2027-07-14T19:00')).toBe('2027-07-14T16:00:00.000Z');
  });

  it('goes back to the same wall time', () => {
    for (const local of ['2027-01-14T19:00', '2027-07-14T08:30', '2027-12-31T23:59']) {
      expect(isoToCairoLocal(cairoLocalToIso(local)!)).toBe(local);
    }
  });

  it('refuses text that is not a date and time', () => {
    expect(cairoLocalToIso('')).toBeNull();
    expect(cairoLocalToIso('tomorrow')).toBeNull();
  });
});
