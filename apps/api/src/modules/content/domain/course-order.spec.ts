import { describe, expect, it } from 'vitest';
import { orderBlocks, type OrderEntry, splitAtVideos } from './course-order.js';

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

describe('splitAtVideos', () => {
  const ties = new Map([
    ['quiz', { lessonId: 'speed', videoId: 'v1' }],
    ['quiz2', { lessonId: 'speed', videoId: 'v2' }],
  ]);
  const items = [
    entry('speed'),
    entry('quiz2', { kind: 'EXAM' }),
    entry('quiz', { kind: 'EXAM' }),
    entry('force'),
  ];

  it('puts each exam after its video, in the order of the videos', () => {
    const videos = new Map([
      [
        'speed',
        [
          { id: 'v1', finished: true },
          { id: 'v2', finished: false },
          { id: 'v3', finished: false },
        ],
      ],
    ]);
    const { entries, partOf } = splitAtVideos(items, ties, videos);
    expect(entries.map((e) => e.id)).toEqual([
      'speed',
      'quiz',
      'speed@v2',
      'quiz2',
      'speed@v3',
      'force',
    ]);
    expect(entries[0].finished).toBe(true);
    expect(partOf.get('v3')).toBe('speed@v3');
    // The second video waits for the first exam; the lesson page itself stays open.
    const blocks = orderBlocks(entries);
    expect(blocks.has('speed')).toBe(false);
    expect(blocks.has('quiz')).toBe(false);
    expect(blocks.get('speed@v2')?.id).toBe('quiz');
  });

  it('counts every part finished once the whole lesson is', () => {
    const videos = new Map([
      [
        'speed',
        [
          { id: 'v1', finished: false },
          { id: 'v2', finished: false },
        ],
      ],
    ]);
    const done = splitAtVideos(
      items.map((i) => (i.id === 'speed' ? { ...i, finished: true } : i)),
      ties,
      videos,
    );
    expect(done.entries.filter((e) => e.lessonId === 'speed').every((e) => e.finished)).toBe(true);
  });
});
