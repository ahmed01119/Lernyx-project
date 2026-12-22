import { describe, expect, it } from 'vitest';
import { examSettingsSchema, questionSchema } from './exam.schemas.js';

const codes = (value: unknown) => {
  const result = questionSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}:${i.message}`);
};

const choice = (kind: string, rights: boolean[]) => ({
  kind,
  body: 'Which?',
  points: 2,
  options: rights.map((isCorrect, i) => ({ body: `Option ${i + 1}`, isCorrect })),
});

describe('question rules', () => {
  it('needs exactly one right choice for a single-answer question', () => {
    expect(codes(choice('SINGLE', [true, false]))).toEqual([]);
    expect(codes(choice('SINGLE', [true, true]))).toEqual(['options:ONE_CORRECT']);
    expect(codes(choice('SINGLE', [true]))).toEqual(['options:TOO_FEW']);
  });

  it('needs at least one right choice for a several-answer question, and at most six', () => {
    expect(codes(choice('MULTIPLE', [true, true, false]))).toEqual([]);
    expect(codes(choice('MULTIPLE', [false, false]))).toEqual(['options:NO_CORRECT']);
    expect(codes(choice('MULTIPLE', [true, false, false, false, false, false, false]))).toEqual([
      'options:TOO_MANY',
    ]);
  });

  it('gives true or false an answer and no choices; a written question neither', () => {
    expect(codes({ kind: 'TRUE_FALSE', body: 'Sky is blue.', points: 1, answer: false })).toEqual(
      [],
    );
    expect(codes({ kind: 'TRUE_FALSE', body: 'Sky is blue.', points: 1 })).toEqual([
      'answer:REQUIRED',
    ]);
    expect(codes({ kind: 'ESSAY', body: 'Explain.', points: 5 })).toEqual([]);
    expect(codes({ ...choice('ESSAY', [true, false]), answer: null })).toEqual(['options:INVALID']);
  });

  it('keeps points between 1 and 100', () => {
    expect(codes({ kind: 'ESSAY', body: 'Explain.', points: 0 })).toEqual(['points:INVALID']);
    expect(codes({ kind: 'ESSAY', body: 'Explain.', points: 101 })).toEqual(['points:INVALID']);
  });
});

describe('exam settings', () => {
  const settings = {
    version: 1,
    title: 'Unit test',
    instructions: '',
    durationMinutes: null,
    opensAt: '2027-01-10T08:00:00+02:00',
    closesAt: '2027-01-10T20:00:00+02:00',
    maxAttempts: 1,
    shuffleQuestions: false,
    shuffleOptions: false,
    reveal: 'AFTER_CLOSE',
  };

  it('closes after it opens', () => {
    expect(examSettingsSchema.safeParse(settings).success).toBe(true);
    const wrong = examSettingsSchema.safeParse({ ...settings, closesAt: settings.opensAt });
    expect(wrong.error?.issues.map((i) => i.message)).toEqual(['BEFORE_OPEN']);
  });
});

describe('pass mark (D88)', () => {
  it('rounds up, and waits for the teacher when written answers could change it', async () => {
    const { passMark, passState } = await import('./attempt.schemas.js');
    expect(passMark(10, 50)).toBe(5);
    expect(passMark(7, 50)).toBe(4);
    expect(passMark(10, null)).toBeNull();
    expect(passState(5, 10, 0, 50)).toBe(true);
    expect(passState(4, 10, 0, 50)).toBe(false);
    expect(passState(4, 10, 1, 50)).toBeNull();
    expect(passState(6, 10, 1, 50)).toBe(true);
    expect(passState(0, 10, 0, null)).toBeNull();
  });
});
