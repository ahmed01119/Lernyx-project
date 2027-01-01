import { HttpStatus } from '@nestjs/common';
import type { SaleTarget } from '@edu/shared';
import { AppError } from '../../../common/errors/app-error.js';

interface TargetIds {
  courseId: string | null;
  bookId: string | null;
  bundleId: string | null;
}

/** A course, book or bundle as the columns that point at it. */
export function targetIds({ kind, id }: SaleTarget): TargetIds {
  return {
    courseId: kind === 'COURSE' ? id : null,
    bookId: kind === 'BOOK' ? id : null,
    bundleId: kind === 'BUNDLE' ? id : null,
  };
}

export function targetOf(row: TargetIds & { kind: SaleTarget['kind'] }): SaleTarget {
  return { kind: row.kind, id: (row.courseId ?? row.bookId ?? row.bundleId)! };
}

export function targetNotFound({ kind }: SaleTarget): AppError {
  return new AppError(`${kind}_NOT_FOUND`, HttpStatus.NOT_FOUND);
}
