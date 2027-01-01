import { assistantFits } from './assistant-grades.js';

describe('assistantFits', () => {
  it.each([
    ['GENERAL', 'SECONDARY'],
    ['AZHAR', 'SECONDARY'],
    ['EGYPTIAN_BACCALAUREATE', 'SECONDARY'],
    ['BRITISH', 'IGCSE'],
    ['BRITISH', 'A_LEVEL'],
    ['AMERICAN', 'HIGH'],
  ])('takes %s %s', (system, stage) => expect(assistantFits({ system, stage })).toBe(true));

  it.each([
    ['GENERAL', 'PREPARATORY'],
    ['BRITISH', 'LOWER_SECONDARY'],
    ['AMERICAN', 'MIDDLE'],
    ['NEW_SYSTEM', 'SECONDARY'],
  ])('leaves out %s %s', (system, stage) => expect(assistantFits({ system, stage })).toBe(false));

  it('leaves out a student with no grade', () => expect(assistantFits(undefined)).toBe(false));
});
