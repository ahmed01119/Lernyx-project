import { describe, expect, it } from 'vitest';
import {
  watermarkText,
  heartbeatSchema,
  markPieces,
  percentOf,
  pieceCount,
  rangesLength,
  watchedSeconds,
} from './learning.schemas.js';

describe('progress pieces', () => {
  it('counts what was watched once, however often', () => {
    let pieces = markPieces('', [[0, 30]], 100);
    pieces = markPieces(pieces, [[0, 30]], 100);
    expect(watchedSeconds(pieces, 100)).toBe(30);
    expect(pieces.length).toBe(pieceCount(100));
  });

  it('does not count a piece brushed past by a jump', () => {
    const pieces = markPieces('', [[9, 11]], 100);
    expect(watchedSeconds(pieces, 100)).toBe(0);
    expect(watchedSeconds(markPieces('', [[7, 10]], 100), 100)).toBe(5);
  });

  it('handles the short last piece and ranges past the end', () => {
    const pieces = markPieces('', [[95, 200]], 98);
    expect(watchedSeconds(pieces, 98)).toBe(3);
    expect(percentOf(watchedSeconds(markPieces('', [[0, 98]], 98), 98), 98)).toBe(100);
  });

  it('measures ranges and refuses a range that ends before it starts', () => {
    expect(
      rangesLength([
        [0, 10],
        [20, 25],
      ]),
    ).toBe(15);
    expect(heartbeatSchema.safeParse({ positionSeconds: 1, ranges: [[5, 2]] }).success).toBe(false);
  });

  it('writes the watermark from the number, or the email when there is none', () => {
    expect(watermarkText('سارة محمود', '+201001234821', null)).toBe('سارة محمود · 4821');
    expect(watermarkText('Sara', null, 'sara.m@example.com')).toBe('Sara · sar***@example.com');
    expect(watermarkText('Sara', null, null)).toBe('Sara');
  });
});
