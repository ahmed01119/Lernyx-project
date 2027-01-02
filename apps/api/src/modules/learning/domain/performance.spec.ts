import type { PerformanceFacts, PerformanceMark } from '@edu/shared';
import {
  factsKey,
  keepsToNumbers,
  type SummaryWords,
  tidyWords,
  topicsOf,
  trendOf,
} from './performance.js';

const mark = (percent: number, classAverage: number | null = null): PerformanceMark => ({
  itemId: 'i',
  kind: 'EXAM',
  title: 'Quiz',
  score: percent,
  max: 100,
  percent,
  at: '2026-12-01T00:00:00.000Z',
  classAverage,
});
const words = (more: Partial<SummaryWords> = {}): SummaryWords => ({
  well: ['Good at forces.'],
  hard: [],
  changed: null,
  actions: [],
  ...more,
});

describe('trendOf', () => {
  it('needs three marks', () => {
    expect(trendOf([mark(10), mark(90)])).toBeNull();
  });

  it('compares the latest marks with those before', () => {
    expect(trendOf([mark(50), mark(60), mark(80)])).toEqual({
      direction: 'UP',
      earlier: 55,
      latest: 80,
    });
    const falling = [90, 90, 90, 90, 90, 60, 60, 60].map((p) => mark(p));
    expect(trendOf(falling)).toMatchObject({ direction: 'DOWN', earlier: 90, latest: 60 });
    expect(trendOf([mark(70), mark(70), mark(75)])?.direction).toBe('STEADY');
  });
});

describe('topicsOf', () => {
  it('adds up a topic and leaves out questions without one', () => {
    const q = (topic: string | null, lost: number) => ({ topic, lost, points: 5 });
    expect(topicsOf([q('Motion', 1), q(null, 5), q('Force', 3), q('Motion', 4)])).toEqual([
      { topic: 'Motion', lost: 5, points: 10 },
      { topic: 'Force', lost: 3, points: 5 },
    ]);
  });
});

describe('factsKey', () => {
  const facts = (marks: PerformanceMark[]): PerformanceFacts => ({
    marks,
    average: null,
    trend: null,
    lost: [],
    topics: [],
    missed: [],
    lessons: { out: 1, finished: 0 },
    lastWatchedAt: null,
    live: { held: 0, attended: 0 },
    groups: null,
  });

  it('moves with the student, not with the class', () => {
    expect(factsKey(facts([mark(50, 60)]))).toBe(factsKey(facts([mark(50, 70)])));
    expect(factsKey(facts([mark(50)]))).not.toBe(factsKey(facts([mark(51)])));
  });
});

describe('keepsToNumbers', () => {
  const sent = '{"percent":60,"at":"2026-12-30","score":7.5}';

  it('accepts the numbers it was given, in either digits', () => {
    expect(keepsToNumbers(words({ hard: ['60% on 30/12', 'حصل على ٦٠ و٧٫٥'] }), sent)).toBe(true);
  });

  it('refuses any other, wherever it is', () => {
    expect(keepsToNumbers(words({ changed: 'Up by 13.' }), sent)).toBe(false);
    expect(keepsToNumbers(words({ actions: ['أعطه ٥ أسئلة'] }), sent)).toBe(false);
  });
});

describe('tidyWords', () => {
  it('keeps three lines a part and drops empty ones', () => {
    const tidy = tidyWords(words({ actions: ['a', ' ', 'b', 'c', 'd'], changed: ' ' }));
    expect(tidy).toMatchObject({ actions: ['a', 'b', 'c'], changed: null });
  });

  it('refuses what says nothing or goes on too long', () => {
    expect(tidyWords(words({ well: [] }))).toBeNull();
    expect(tidyWords(words({ hard: ['x'.repeat(501)] }))).toBeNull();
  });
});
