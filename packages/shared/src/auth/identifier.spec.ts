import { describe, expect, it } from 'vitest';
import { normalizeEgyptianMobile, parseIdentifier } from './identifier.js';

describe('normalizeEgyptianMobile', () => {
  it.each([
    '01012345678',
    '+201012345678',
    '00201012345678',
    '201012345678',
    '010 1234 5678',
    '+20-101-234-5678',
    '٠١٠١٢٣٤٥٦٧٨',
    '۰۱۰۱۲۳۴۵۶۷۸',
  ])('normalizes %s', (input) => {
    expect(normalizeEgyptianMobile(input)).toBe('+201012345678');
  });

  it.each(['0101234567', '01312345678', '+966501234567', '0221234567', 'abc'])(
    'rejects %s',
    (input) => {
      expect(normalizeEgyptianMobile(input)).toBeNull();
    },
  );

  it('accepts all four operator prefixes', () => {
    for (const prefix of ['010', '011', '012', '015']) {
      expect(normalizeEgyptianMobile(`${prefix}12345678`)).toBe(`+2${prefix}12345678`);
    }
  });
});

describe('parseIdentifier', () => {
  it('lower-cases emails', () => {
    expect(parseIdentifier(' Sara@Example.COM ')).toEqual({
      kind: 'email',
      value: 'sara@example.com',
    });
  });

  it('detects phones', () => {
    expect(parseIdentifier('01112345678')).toEqual({ kind: 'phone', value: '+201112345678' });
  });

  it('rejects invalid emails', () => {
    expect(parseIdentifier('not@valid')).toBeNull();
  });
});
