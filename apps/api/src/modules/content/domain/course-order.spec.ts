import { describe, expect, it } from 'vitest';
import { orderBlocks, type OrderEntry } from './course-order.js';

const entry = (id: string, over: Partial<OrderEntry> = {}): OrderEntry => ({
  id,
  kind: 'LESSON',
  title: id,
  openable: true,
  counts: true,
  finished: false,
  ...over,
});

describe('orderBlocks', () => {
  it('opens the first unfinished item and holds the rest behind it', () => {
    const blocks = orderBlocks([
      entry('a', { finished: true }),
      entry('b'),
      entry('c', { kind: 'EXAM' }),
      entry('d'),
    ]);
    expect(blocks.has('a')).toBe(false);
    expect(blocks.has('b')).toBe(false);
    expect(blocks.get('c')?.id).toBe('b');
    expect(blocks.get('d')?.id).toBe('b');
  });

  it('opens everything once all is finished', () => {
    expect(orderBlocks([entry('a', { finished: true }), entry('b', { finished: true })]).size).toBe(
      0,
    );
  });

  it('skips empty lessons and items the student cannot open', () => {
    const blocks = orderBlocks([
      entry('empty', { counts: false }),
      entry('paid', { openable: false }),
      entry('free'),
      entry('next'),
    ]);
    expect(blocks.has('free')).toBe(false);
    expect(blocks.get('next')?.id).toBe('free');
  });
});
