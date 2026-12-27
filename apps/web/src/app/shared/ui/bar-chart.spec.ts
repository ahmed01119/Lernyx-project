import { describe, expect, it } from 'vitest';
import { scaleTop } from './bar-chart';

describe('chart scale', () => {
  it('gives counts whole steps', () => {
    expect(scaleTop(2)).toBe(4);
    expect(scaleTop(0)).toBe(4);
    expect(scaleTop(13)).toBe(20);
    expect(scaleTop(25)).toBe(40);
  });

  it('gives amounts round steps', () => {
    expect(scaleTop(3150, false)).toBe(4000);
    expect(scaleTop(0.8, false)).toBe(0.8);
  });
});
