import { HttpStatus } from '@nestjs/common';
import {
  type ExamQuestion,
  QUESTION_IMAGE_SOURCE_MAX_BYTES,
  type questionSchema,
} from '@edu/shared';
import type { z } from 'zod';
import { AppError } from '../../../common/errors/app-error.js';
import type { PhotoStorage } from '../../public-page/application/photo-storage.port.js';
import { readQuestionImage } from '../domain/question-image.js';
import type { QuestionOptionRow, QuestionRow } from '../infrastructure/exam.schema.js';

// What a question holds, written and shown the same way in an exam and in the bank (M9.1).

type QuestionInput = z.output<typeof questionSchema>;

export function questionFields(input: QuestionInput) {
  return {
    kind: input.kind,
    body: input.body,
    explanation: input.explanation || null,
    answer: input.kind === 'TRUE_FALSE' ? input.answer : null,
  };
}

export function choices(input: QuestionInput): { body: string; isCorrect: boolean }[] {
  return input.kind === 'SINGLE' || input.kind === 'MULTIPLE' ? input.options : [];
}

/** The small WebP kept of an uploaded picture; refuses files too large or not a picture. */
export async function questionImage(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes.length > QUESTION_IMAGE_SOURCE_MAX_BYTES) {
    throw new AppError('QUESTION_IMAGE_TOO_LARGE', HttpStatus.PAYLOAD_TOO_LARGE, {
      extensions: { limitBytes: QUESTION_IMAGE_SOURCE_MAX_BYTES },
    });
  }
  const image = await readQuestionImage(bytes);
  if (!image) throw new AppError('QUESTION_IMAGE_INVALID', HttpStatus.UNPROCESSABLE_ENTITY);
  return image;
}

export function questionView(
  question: QuestionRow,
  options: QuestionOptionRow[],
  points: number,
  photos: PhotoStorage,
): Omit<ExamQuestion, 'bankQuestionId'> {
  return {
    id: question.id,
    kind: question.kind,
    body: question.body,
    imageUrl: question.imageRef ? photos.url(question.imageRef) : null,
    points,
    explanation: question.explanation,
    answer: question.answer,
    options: options.map((o) => ({ id: o.id, body: o.body, isCorrect: o.isCorrect })),
  };
}
