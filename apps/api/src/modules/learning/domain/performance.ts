import { createHash } from 'node:crypto';
import { PERFORMANCE_LIMITS, type PerformanceFacts, type PerformanceMark } from '@edu/shared';
import { westernDigits } from '../../ai/domain/hide-people.js';

const mean = (marks: PerformanceMark[]) =>
  Math.round(marks.reduce((sum, m) => sum + m.percent, 0) / marks.length);

export const averageOf = (marks: PerformanceMark[]) => (marks.length > 0 ? mean(marks) : null);

/** The latest marks (half of them, three at most) against all those before. */
export function trendOf(marks: PerformanceMark[]): PerformanceFacts['trend'] {
  if (marks.length < PERFORMANCE_LIMITS.marks) return null;
  const n = Math.min(3, Math.floor(marks.length / 2));
  const earlier = mean(marks.slice(0, -n));
  const latest = mean(marks.slice(-n));
  const change = latest - earlier;
  const direction =
    Math.abs(change) < PERFORMANCE_LIMITS.change ? 'STEADY' : change > 0 ? 'UP' : 'DOWN';
  return { direction, earlier, latest };
}

/** Points lost by topic, the most first. */
export function topicsOf(
  lost: { topic: string | null; lost: number; points: number }[],
): PerformanceFacts['topics'] {
  const byTopic = new Map<string, { topic: string; lost: number; points: number }>();
  for (const q of lost) {
    if (!q.topic) continue;
    const t = byTopic.get(q.topic) ?? { topic: q.topic, lost: 0, points: 0 };
    t.lost += q.lost;
    t.points += q.points;
    byTopic.set(q.topic, t);
  }
  return [...byTopic.values()].sort((a, b) => b.lost - a.lost).slice(0, 5);
}

/**
 * Tells whether anything about the student changed since a summary. The class average is left
 * out: it moves with every other student.
 */
export function factsKey(facts: PerformanceFacts): string {
  const own = { ...facts, marks: facts.marks.map((m) => ({ ...m, classAverage: null })) };
  return createHash('sha256').update(JSON.stringify(own)).digest('hex');
}

/** What AI writes. */
export interface SummaryWords {
  well: string[];
  hard: string[];
  changed: string | null;
  actions: string[];
}

const NUMBER = /\d+(?:[.,٫]\d+)?/g;
const numbersIn = (text: string) =>
  (westernDigits(text).match(NUMBER) ?? []).map((n) => Number(n.replace(/[,٫]/, '.')));

/**
 * True when every number AI wrote is one it was given (D120 rule 3). It catches a number made
 * up, not one put beside the wrong thing (a day of a date, say): the facts stay on the page for that.
 */
export function keepsToNumbers(words: SummaryWords, sent: string): boolean {
  const known = new Set(numbersIn(sent));
  const all = [...words.well, ...words.hard, words.changed ?? '', ...words.actions];
  return all.every((line) => numbersIn(line).every((n) => known.has(n)));
}

const LINES = 3;
const LINE_MAX = 500;

/** Trimmed to three lines a part; null when a line is far too long or nothing is left. */
export function tidyWords(words: SummaryWords): SummaryWords | null {
  const lines = (part: string[]) =>
    part
      .map((l) => l.trim())
      .filter((l) => l)
      .slice(0, LINES);
  const tidy = {
    well: lines(words.well),
    hard: lines(words.hard),
    changed: words.changed?.trim() || null,
    actions: lines(words.actions),
  };
  const all = [...tidy.well, ...tidy.hard, ...tidy.actions, tidy.changed ?? ''];
  if (all.some((l) => l.length > LINE_MAX)) return null;
  return tidy.well.length + tidy.hard.length > 0 ? tidy : null;
}
