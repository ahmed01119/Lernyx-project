import { describe, expect, it } from 'vitest';
import { SELLING_NOTIFICATIONS } from '../app/app-client.js';
import { goesToPhone, PUSH_TEXTS, pushDeviceSchema, pushText } from './push.js';

describe('notifications on the phone', () => {
  it('say what happened and from whom, and nothing else that is in them', () => {
    const params = { workspace: 'مستر هاني', title: 'امتحان الباب الأول', name: 'مريم', mark: 9 };
    expect(pushText('ATTEMPT_GRADED', params, 'ar')).toEqual({
      title: 'اكتمل تصحيح امتحانك',
      body: 'مستر هاني',
    });
    expect(pushText('FAMILY_WEEK', { name: 'مريم' }, 'en')).toEqual({
      title: 'The weekly summary is ready',
      body: 'Lernova',
    });
    // No place to put a value in any of them.
    expect(JSON.stringify(PUSH_TEXTS)).not.toMatch(/[{}]{2}[^"]*[a-z]+}}/);
  });

  it('leave out what is about paying, and the team', () => {
    for (const kind of SELLING_NOTIFICATIONS) expect(goesToPhone(kind, null)).toBe(false);
    for (const kind of ['RECEIPTS_WAITING', 'INVITATION', 'ASSISTANT_CONCERN'] as const) {
      expect(goesToPhone(kind, null)).toBe(false);
    }
    expect(goesToPhone('COMPLAINT_PLATFORM_CLOSED', '/w/hany/complaints/1')).toBe(false);
    expect(goesToPhone('COMPLAINT_PLATFORM_CLOSED', '/family/complaints/1')).toBe(true);
  });

  it('takes only what looks like an installation id', () => {
    const ok = (installationId: string) =>
      pushDeviceSchema.safeParse({ installationId, locale: 'ar' }).success;
    expect(ok('cXk1-2_abcDEFghijkLMN')).toBe(true);
    expect(ok('short')).toBe(false);
    expect(ok('has spaces in the middle')).toBe(false);
  });
});
