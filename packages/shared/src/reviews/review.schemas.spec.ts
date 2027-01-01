import { describe, expect, it } from 'vitest';
import {
  decideReviewSchema,
  lessonsToRate,
  mayRate,
  reportReviewSchema,
  reviewerName,
  saveReviewSchema,
} from './review.schemas.js';

describe('course ratings', () => {
  it('shows a first name and one letter only', () => {
    expect(reviewerName('ندى عماد حسن')).toBe('ندى ع.');
    expect(reviewerName(' عبد الرحمن محمد ')).toBe('عبد الرحمن م.');
    expect(reviewerName('Nada Emad')).toBe('Nada E.');
    expect(reviewerName('ندى')).toBe('ندى');
    expect(reviewerName('عبد الله')).toBe('عبد الله');
  });

  it('asks for three finished lessons, or all of a shorter course', () => {
    expect(lessonsToRate(10)).toBe(3);
    expect([mayRate(2, 10), mayRate(3, 10), mayRate(1, 2), mayRate(2, 2)]).toEqual([
      false,
      true,
      false,
      true,
    ]);
    expect(mayRate(0, 0)).toBe(false);
  });

  it('takes one to five whole stars and an optional comment', () => {
    expect(saveReviewSchema.parse({ stars: 5, comment: '  ' })).toEqual({
      stars: 5,
      comment: null,
    });
    expect(saveReviewSchema.parse({ stars: 1 }).comment).toBeNull();
    for (const stars of [0, 6, 2.5])
      expect(saveReviewSchema.safeParse({ stars }).success).toBe(false);
    expect(saveReviewSchema.safeParse({ stars: 3, comment: 'x'.repeat(501) }).success).toBe(false);
  });

  it('asks why when hiding, or when reporting for another reason', () => {
    expect(decideReviewSchema.safeParse({ version: 1, hide: true }).success).toBe(false);
    expect(decideReviewSchema.safeParse({ version: 1, hide: false }).success).toBe(true);
    expect(reportReviewSchema.safeParse({ version: 1, reason: 'OTHER' }).success).toBe(false);
    expect(reportReviewSchema.safeParse({ version: 1, reason: 'ABUSE' }).success).toBe(true);
  });
});
