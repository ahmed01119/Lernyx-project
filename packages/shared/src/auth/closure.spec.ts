import { describe, expect, it } from 'vitest';
import { reviewerName } from '../reviews/review.schemas.js';
import { loginRequestSchema } from './auth.schemas.js';
import { ERASED_NAME, erasedAfter } from './closure.js';

describe('closing an account', () => {
  it('erases 30 days after closing', () => {
    expect(new Date(erasedAfter(new Date('2026-12-31T10:00:00Z'))).toISOString()).toBe(
      '2027-01-30T10:00:00.000Z',
    );
  });

  it('never opens an account again unless asked to', () => {
    const login = {
      identifier: 'student@example.com',
      password: 'x',
      device: { id: 'q'.repeat(32), platform: 'WEB', label: 'Test' },
    };
    expect(loginRequestSchema.parse(login).restore).toBe(false);
  });

  it('shows an erased reviewer whole, not as a first name and a letter', () => {
    expect(reviewerName(ERASED_NAME)).toBe(ERASED_NAME);
  });
});
