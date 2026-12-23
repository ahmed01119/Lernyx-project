import { describe, expect, it } from 'vitest';
import { lessonBefore, videoTies } from './video-exams.js';

const outline = [
  { id: 'speed', kind: 'LESSON' as const, unitId: 'u1' },
  { id: 'quiz', kind: 'EXAM' as const, unitId: 'u1' },
  { id: 'quiz2', kind: 'EXAM' as const, unitId: 'u1' },
  { id: 'opening', kind: 'EXAM' as const, unitId: 'u2' },
];

describe('video exams', () => {
  it('finds the lesson before an exam within its unit, over other exams', () => {
    expect(lessonBefore(outline, 'quiz')?.id).toBe('speed');
    expect(lessonBefore(outline, 'quiz2')?.id).toBe('speed');
    expect(lessonBefore(outline, 'opening')).toBeNull();
  });

  it('keeps only ties to a video of that lesson', () => {
    const ties = videoTies(
      outline,
      new Map([
        ['quiz', 'v1'],
        ['quiz2', 'gone'],
        ['opening', 'v1'],
      ]),
      new Map([['speed', ['v1', 'v2']]]),
    );
    expect([...ties.keys()]).toEqual(['quiz']);
    expect(ties.get('quiz')).toEqual({ lessonId: 'speed', videoId: 'v1' });
  });
});
