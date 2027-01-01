import {
  announcedFeatures,
  NEW_FOR_DAYS,
  SHIPPED_FEATURES,
  SPOTLIGHT_POINTS,
} from './feature-catalogue';
import ar from '../../core/i18n/ar.json';
import en from '../../core/i18n/en.json';

describe('announcedFeatures', () => {
  it('lists every shipped feature, newest first', () => {
    const list = announcedFeatures(new Date('2026-12-20'));
    expect(list).toHaveLength(SHIPPED_FEATURES.length);
    const dates = list.map((f) => f.shippedOn);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it(`marks a feature as new for ${NEW_FOR_DAYS} days after release`, () => {
    const byKey = (today: string) =>
      Object.fromEntries(announcedFeatures(new Date(today)).map((f) => [f.key, f.isNew]));
    expect(byKey('2026-12-20')['accounts']).toBe(true);
    expect(byKey('2027-02-01')['accounts']).toBe(false);
  });

  it('has Arabic and English copy for every feature', () => {
    for (const { key } of SHIPPED_FEATURES) {
      for (const dict of [ar, en] as { landing: { items: Record<string, unknown> } }[]) {
        expect(dict.landing.items[key]).toMatchObject({
          title: expect.any(String),
          body: expect.any(String),
        });
      }
    }
  });

  it('gives every main feature its own look and its points in both languages', () => {
    const main = SHIPPED_FEATURES.filter((f) => f.spotlight);
    expect(new Set(main.map((f) => f.spotlight)).size).toBe(main.length);
    for (const { key } of main) {
      for (const dict of [ar, en] as {
        landing: { items: Record<string, { points?: Record<string, string> }> };
      }[]) {
        for (const n of SPOTLIGHT_POINTS) expect(dict.landing.items[key]?.points?.[n]).toBeTruthy();
      }
    }
  });
});
