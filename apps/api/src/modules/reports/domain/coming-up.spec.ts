import { describe, expect, it } from 'vitest';
import { itemComing, type ItemState } from './coming-up.js';

const now = new Date('2027-01-10T10:00:00Z');
const inDays = (d: number) => new Date(now.getTime() + d * 86_400_000);
const exam = (over: Partial<ItemState> = {}): ItemState => ({
  id: 'e',
  kind: 'EXAM',
  publishAt: inDays(-30),
  releaseAt: null,
  opensAt: null,
  closesAt: inDays(3),
  maxAttempts: 1,
  dueAt: null,
  extras: [],
  used: 0,
  sent: false,
  seen: false,
  handedIn: false,
  ...over,
});

describe('coming up', () => {
  it('shows an exam closing in the window that the student never sent', () => {
    expect(itemComing(exam(), now, 14)).toEqual({
      kind: 'EXAM_CLOSES',
      at: inDays(3),
      attempts: null,
    });
    expect(itemComing(exam({ sent: true }), now, 14)).toBeNull();
    expect(itemComing(exam({ closesAt: inDays(20) }), now, 14)).toBeNull();
    expect(itemComing(exam({ closesAt: null }), now, 14)).toBeNull();
  });

  it('shows an exam opening soon, once it is out by then', () => {
    expect(itemComing(exam({ opensAt: inDays(2), closesAt: inDays(5) }), now, 14)?.kind).toBe(
      'EXAM_OPENS',
    );
    expect(
      itemComing(exam({ opensAt: inDays(2), releaseAt: inDays(4), closesAt: null }), now, 14),
    ).toBeNull();
    expect(itemComing(exam({ releaseAt: inDays(1) }), now, 14)).toBeNull();
  });

  it('shows an unused extra attempt until its own closing time', () => {
    const given = exam({
      closesAt: inDays(-1),
      used: 1,
      sent: true,
      extras: [{ attempts: 2, closesAt: inDays(4) }],
    });
    expect(itemComing(given, now, 14)).toEqual({
      kind: 'EXTRA_ATTEMPT',
      at: inDays(4),
      attempts: 2,
    });
    expect(itemComing({ ...given, used: 3 }, now, 14)).toBeNull();
    expect(itemComing({ ...given, seen: true }, now, 14)).toBeNull();
    expect(
      itemComing({ ...given, extras: [{ attempts: 1, closesAt: inDays(-0.5) }] }, now, 14),
    ).toBeNull();
  });

  it('shows an assignment due soon until it is sent', () => {
    const hw = exam({ kind: 'ASSIGNMENT', closesAt: null, maxAttempts: null, dueAt: inDays(6) });
    expect(itemComing(hw, now, 14)).toEqual({
      kind: 'ASSIGNMENT_DUE',
      at: inDays(6),
      attempts: null,
    });
    expect(itemComing({ ...hw, handedIn: true }, now, 14)).toBeNull();
    expect(itemComing({ ...hw, dueAt: inDays(-1) }, now, 14)).toBeNull();
  });
});
