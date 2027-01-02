import { describe, expect, it } from 'vitest';
import { allocate } from './dues.js';

const due = (amountPiasters: number, discountPiasters = 0) => ({
  amountPiasters,
  discountPiasters,
});

describe('allocate', () => {
  it('pays the oldest dues first, and part of the next', () => {
    const result = allocate([due(30_000), due(30_000), due(30_000)], 45_000);
    expect(result.dues.map((d) => [d.status, d.paidPiasters, d.leftPiasters])).toEqual([
      ['PAID', 30_000, 0],
      ['PART', 15_000, 15_000],
      ['OPEN', 0, 30_000],
    ]);
    expect(result).toMatchObject({ owedPiasters: 45_000, creditPiasters: 0 });
  });

  it('counts discounts and waived dues, and keeps the rest as credit', () => {
    const result = allocate([due(30_000, 30_000), due(30_000, 10_000)], 50_000);
    expect(result.dues.map((d) => d.status)).toEqual(['WAIVED', 'PAID']);
    expect(result).toMatchObject({ owedPiasters: 0, creditPiasters: 30_000 });
  });

  it('owes everything with nothing paid', () => {
    expect(allocate([due(5_000), due(5_000)], 0)).toMatchObject({
      owedPiasters: 10_000,
      creditPiasters: 0,
    });
  });
});
