import type { ResultQuestion } from '@edu/shared';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { helpQuestion, previewOf, readHelpPicture, statusAfter } from './help.js';

const base: ResultQuestion = {
  id: 'q',
  kind: 'SINGLE',
  body: 'What is 2 + 2?',
  points: 2,
  imageUrl: null,
  options: [
    { id: 'a', body: '3', isCorrect: false },
    { id: 'b', body: '4', isCorrect: true },
  ],
  answer: null,
  explanation: null,
  mine: { questionId: 'q', optionIds: ['a'], answer: null, text: '' },
  earned: 0,
  note: null,
};

describe('helpQuestion', () => {
  it('keeps the chosen and the right options in words', () => {
    expect(helpQuestion(base, 3)).toEqual({
      number: 3,
      kind: 'SINGLE',
      body: 'What is 2 + 2?',
      mine: '3',
      right: '4',
      earned: 0,
      points: 2,
    });
  });

  it('joins several options and leaves an unanswered question empty', () => {
    const multiple = {
      ...base,
      kind: 'MULTIPLE' as const,
      options: [
        { id: 'a', body: 'x', isCorrect: true },
        { id: 'b', body: 'y', isCorrect: true },
      ],
      mine: null,
    };
    expect(helpQuestion(multiple, 1)).toMatchObject({ mine: null, right: 'x · y' });
  });

  it('keeps true or false as a word the web app translates', () => {
    const tf = {
      ...base,
      kind: 'TRUE_FALSE' as const,
      options: [],
      answer: true,
      mine: { questionId: 'q', optionIds: [], answer: false, text: '' },
    };
    expect(helpQuestion(tf, 1)).toMatchObject({ mine: 'false', right: 'true' });
  });

  it('keeps what was written, with no right answer', () => {
    const essay = {
      ...base,
      kind: 'ESSAY' as const,
      options: [],
      mine: { questionId: 'q', optionIds: [], answer: null, text: '  Newton  ' },
      earned: null,
    };
    expect(helpQuestion(essay, 1)).toMatchObject({ mine: 'Newton', right: null, earned: null });
  });
});

describe('statusAfter', () => {
  it('waits for the other side, and takes nothing once closed', () => {
    expect(statusAfter('NEW', true)).toBe('ANSWERED');
    expect(statusAfter('ANSWERED', false)).toBe('NEW');
    expect(statusAfter('NEW', false)).toBe('NEW');
    expect(statusAfter('CLOSED', false)).toBeNull();
  });
});

describe('previewOf', () => {
  it('makes one short line', () => {
    expect(previewOf('a\n\n b')).toBe('a b');
    expect(previewOf('x'.repeat(200))).toHaveLength(140);
  });
});

describe('readHelpPicture', () => {
  it('keeps a picture as a JPEG and refuses anything else', async () => {
    const png = await sharp({
      create: { width: 40, height: 20, channels: 3, background: '#ff0000' },
    })
      .png()
      .toBuffer();
    const kept = await readHelpPicture(new Uint8Array(png));
    expect(kept && (await sharp(kept).metadata()).format).toBe('jpeg');
    expect(await readHelpPicture(new TextEncoder().encode('%PDF-1.7'))).toBeNull();
  });
});
