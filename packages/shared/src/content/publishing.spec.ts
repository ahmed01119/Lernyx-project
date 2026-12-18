import { describe, expect, it } from 'vitest';
import { courseState, isLessonReleased, lessonReleaseSchema } from './content.schemas.js';

const now = new Date('2027-03-01T10:00:00Z');
const past = '2027-02-28T10:00:00Z';
const future = '2027-03-02T10:00:00Z';

describe('courseState', () => {
  it('reads a future publish time as scheduled', () => {
    expect(courseState({ status: 'DRAFT', publishAt: null }, now)).toBe('DRAFT');
    expect(courseState({ status: 'PUBLISHED', publishAt: past }, now)).toBe('PUBLISHED');
    expect(courseState({ status: 'PUBLISHED', publishAt: future }, now)).toBe('SCHEDULED');
    expect(courseState({ status: 'ARCHIVED', publishAt: past }, now)).toBe('ARCHIVED');
  });
});

describe('isLessonReleased', () => {
  const live = { status: 'PUBLISHED' as const, publishAt: past };
  const withCourse = { visibility: 'WITH_COURSE' as const, releaseAt: null };

  it('shows nothing of a draft or scheduled course', () => {
    expect(isLessonReleased({ status: 'DRAFT', publishAt: null }, withCourse, now)).toBe(false);
    expect(isLessonReleased({ status: 'PUBLISHED', publishAt: future }, withCourse, now)).toBe(
      false,
    );
  });

  it('follows the lesson once the course is live', () => {
    expect(isLessonReleased(live, withCourse, now)).toBe(true);
    expect(isLessonReleased(live, { visibility: 'HIDDEN', releaseAt: null }, now)).toBe(false);
    expect(isLessonReleased(live, { visibility: 'SCHEDULED', releaseAt: future }, now)).toBe(false);
    expect(isLessonReleased(live, { visibility: 'SCHEDULED', releaseAt: past }, now)).toBe(true);
  });

  it('keeps an archived course open to those who have it', () => {
    expect(isLessonReleased({ status: 'ARCHIVED', publishAt: past }, withCourse, now)).toBe(true);
  });
});

describe('lessonReleaseSchema', () => {
  it('needs a time exactly when scheduled', () => {
    const base = { version: 1, isFreePreview: false };
    expect(lessonReleaseSchema.safeParse({ ...base, visibility: 'SCHEDULED' }).success).toBe(false);
    expect(
      lessonReleaseSchema.safeParse({ ...base, visibility: 'HIDDEN', releaseAt: future }).success,
    ).toBe(false);
    expect(
      lessonReleaseSchema.safeParse({ ...base, visibility: 'SCHEDULED', releaseAt: future })
        .success,
    ).toBe(true);
  });
});
