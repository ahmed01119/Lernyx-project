import { describe, expect, it } from 'vitest';
import { WatchTracker } from './watch-tracker';

describe('WatchTracker', () => {
  it('joins steady updates into one stretch and continues it after a report', () => {
    const t = new WatchTracker();
    for (let s = 0; s <= 10; s += 0.25) t.tick(s, true);
    expect(t.take()).toEqual([[0, 10]]);
    t.tick(11, true);
    expect(t.take()).toEqual([[10, 11]]);
  });

  it('does not count a jump, and closes a stretch on pause', () => {
    const t = new WatchTracker();
    t.tick(0, true);
    t.tick(2, true);
    t.tick(50, true);
    t.tick(52, true);
    t.tick(52, false);
    t.tick(52.5, true);
    expect(t.take()).toEqual([
      [0, 2],
      [50, 52],
    ]);
  });

  it('ignores time going back as a new stretch', () => {
    const t = new WatchTracker();
    t.tick(10, true);
    t.tick(12, true);
    t.tick(5, true);
    t.tick(6, true);
    expect(t.take()).toEqual([
      [10, 12],
      [5, 6],
    ]);
  });
});
