import { describe, expect, it } from 'vitest';
import { branchSchema, centerApplicationSchema, roomSchema } from './center.schemas.js';
import { GOVERNORATES } from './governorates.js';

const codes = (r: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) => (r.success ? [] : r.error!.issues.map((i) => `${i.path.join('.')}:${i.message}`));

describe('centers', () => {
  it('lists the 27 governorates once each', () => {
    expect(GOVERNORATES).toHaveLength(27);
    expect(new Set(GOVERNORATES.map((g) => g.code)).size).toBe(27);
  });

  it('needs a phone and a governorate from a center', () => {
    const r = centerApplicationSchema.safeParse({ workspaceName: 'Al Nour', slug: 'al-nour' });
    expect(codes(r).sort()).toEqual(['governorate:INVALID', 'phone:REQUIRED']);
    const ok = centerApplicationSchema.parse({
      workspaceName: 'Al Nour',
      slug: 'Al-Nour',
      phone: '01012345678',
      governorate: 'GIZA',
    });
    expect(ok).toMatchObject({ slug: 'al-nour', phone: '+201012345678', governorate: 'GIZA' });
  });

  it('treats empty branch fields as missing and checks the map link', () => {
    const ok = branchSchema.parse({
      name: ' Dokki ',
      governorate: 'GIZA',
      area: '',
      address: '  ',
      phone: '',
      mapUrl: '',
    });
    expect(ok).toEqual({ name: 'Dokki', governorate: 'GIZA' });
    expect(
      codes(branchSchema.safeParse({ name: 'Dokki', governorate: 'GIZA', mapUrl: 'ftp://x.y' })),
    ).toEqual(['mapUrl:INVALID']);
    expect(
      codes(branchSchema.safeParse({ name: 'Dokki', governorate: 'GIZA', phone: '123' })),
    ).toEqual(['phone:INVALID_PHONE']);
  });

  it('keeps room seats between 1 and 500', () => {
    expect(roomSchema.safeParse({ name: 'Hall A', seats: 40 }).success).toBe(true);
    expect(codes(roomSchema.safeParse({ name: 'Hall A', seats: 0 }))).toEqual(['seats:INVALID']);
    expect(codes(roomSchema.safeParse({ name: '', seats: 501 })).sort()).toEqual([
      'name:REQUIRED',
      'seats:INVALID',
    ]);
  });
});
